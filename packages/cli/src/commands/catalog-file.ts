import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Command } from "commander";
import chalk from "chalk";
import type { Creem } from "creem";
import type { CliContext } from "../lib/context";
import { CliError } from "../lib/errors";
import { CATALOG_FILE_NAME } from "../lib/catalog/file";
import {
  CatalogFileError,
  catalogFileReport,
  parseCatalogFile,
  planCatalogFile,
  type CatalogFileReport,
  type CatalogItemNotInFile,
} from "../lib/catalog/file-plan";
import { readCreemCatalog } from "../lib/migration/catalog";
import type { MigrationPlan } from "../lib/migration/plan";
import {
  describeFailed,
  MIGRATION_EXIT_CODES,
  type MigrationItem,
  type MigrationReport,
} from "../lib/migration/report";
import {
  checkMigration,
  CreemCheckError,
  DryRunIgnoredError,
  executeMigration,
  RateLimitWaitError,
} from "../lib/migration/writer";
import { outputFormat } from "./resource";
import { writeResult } from "../utils/results";

/**
 * ENG-4650: `creem catalog validate` checks a catalog file against the store
 * and shows what an apply would change (ADR catalog-as-code § 2.11). It sends
 * `POST /v1/catalog/validate` and dry runs only.
 *
 * ENG-4651: `creem catalog apply` runs the same check, then writes the entries
 * that change, each as its kind's keyed upsert. It archives and deletes nothing.
 */

const KIND_TITLES = {
  meter: "Meters",
  product: "Products",
  product_group: "Product groups",
  discount: "Discounts",
} as const;
const MARKS = { create: chalk.green("+"), update: chalk.yellow("~"), unchanged: chalk.dim("=") };

/** A catalog file read, planned against the store and checked by Creem. Nothing is written. */
export interface CheckedCatalogFile {
  client: Creem;
  path: string;
  /** The plan after Creem's check: each item says `create`, `update` or `unchanged`, or is `failed`. */
  plan: MigrationPlan;
  notInFile: CatalogItemNotInFile[];
  /** The catalog's revision, read before the store (`revision: true`); else `null`. */
  revision: string | null;
}

/**
 * Reads the file (exit 2 when it isn't a valid catalog file, before any
 * request), reads the store's catalog, and checks every entry with Creem.
 * With `revision`, it reads `GET /v1/catalog/revision` first, so a caller that
 * writes can tell whether the catalog changed after what the check saw.
 */
export async function checkCatalogFile(
  command: Command,
  context: CliContext,
  options: { revision?: boolean } = {},
): Promise<CheckedCatalogFile> {
  const opts = command.optsWithGlobals();
  const path = resolve(opts.file ?? CATALOG_FILE_NAME);
  if (!existsSync(path))
    throw new CliError(
      `${path} does not exist.`,
      MIGRATION_EXIT_CODES.usage,
      "Run `creem catalog init` to write it from the store, or pass --file <path>.",
    );
  let file;
  try {
    file = parseCatalogFile(readFileSync(path, "utf8"));
  } catch (error) {
    if (!(error instanceof CatalogFileError)) throw error;
    throw new CliError(
      `${path} is not a valid catalog file. Nothing was sent.\n${error.problems
        .map((p) => `  ${p.path ? `${p.path}: ` : ""}${p.message}`)
        .join("\n")}`,
      MIGRATION_EXIT_CODES.usage,
      "Correct the file and run the command again.",
    );
  }
  const client = context.client({ environment: opts.environment, timeout: opts.timeout });
  const revision = options.revision ? (await client.catalog.getRevision()).revision : null;
  // A kind the file leaves out is not the file's business: meters are read only for a file that has them.
  const catalog = await readCreemCatalog(client, { meters: file.meters !== undefined });
  const planned = planCatalogFile(file, catalog);
  let plan = planned.plan;
  if (plan.requests.length) {
    try {
      plan = await checkMigration(client, plan, { secrets: [...context.secrets], delayMs: 100 });
    } catch (error) {
      if (error instanceof CreemCheckError) {
        const auth = error.status === 401 || error.status === 403;
        throw new CliError(
          error.message,
          auth ? MIGRATION_EXIT_CODES.auth : MIGRATION_EXIT_CODES.unexpected,
          auth
            ? "Check the Creem API key and its environment."
            : "Run it again when Creem answers.",
        );
      }
      if (error instanceof DryRunIgnoredError)
        throw new CliError(
          error.message.replace("The migration stopped", "The check stopped"),
          MIGRATION_EXIT_CODES.unexpected,
          "Check the Creem environment and API version; the check needs the dry run (write_result.dry_run).",
        );
      if (error instanceof RateLimitWaitError)
        throw new CliError(
          `${error.message.replace("The migration stopped", "The check stopped")} Nothing was written.`,
          MIGRATION_EXIT_CODES.unexpected,
          `Run it again in ${Math.ceil(error.waitMs / 1000)} s.`,
        );
      throw error;
    }
  }
  refuseMissingReferences(plan);
  return { client, path, plan, notInFile: planned.notInFile, revision };
}

/**
 * A reference the store does not have (a meter key, a product key) is only a
 * warning in Creem's dry run, and a 400 on the real write. For a catalog file
 * it is a refusal: an apply must not write the rest and then fail on this entry.
 */
function refuseMissingReferences(plan: MigrationPlan): void {
  for (const item of plan.report.items) {
    if (item.status === "failed") continue;
    const missing = item.warnings.filter((warning) => warning.code === "reference_not_found");
    if (!missing.length) continue;
    const named = missing.flatMap((warning) => /\((.+)\)\.$/.exec(warning.message)?.[1] ?? []);
    item.status = "failed";
    item.error = {
      code: "reference_not_found",
      message: `It names something that neither the file nor the store has${named.length ? `: ${named.join("; ")}` : ""}.`,
      status: null,
      hint: "Add it to the file or correct the key, then run the command again.",
    };
  }
}

/** The report as lines for a terminal. */
export function catalogReportLines(report: CatalogFileReport): string[] {
  const s = report.summary;
  const lines = [
    chalk.bold(
      report.mode === "apply"
        ? `Applied ${report.file} to the ${report.environment} store`
        : `${report.file} against the ${report.environment} store`,
    ),
    `Create ${s.create} · Update ${s.update} · Unchanged ${s.unchanged}` +
      (s.failed ? chalk.red(` · Failed ${s.failed}`) : "") +
      (s.warnings ? chalk.yellow(` · Warnings ${s.warnings}`) : ""),
  ];
  for (const kind of Object.keys(KIND_TITLES) as (keyof typeof KIND_TITLES)[]) {
    const items = report.items.filter((item) => item.kind === kind);
    if (!items.length) continue;
    lines.push("", chalk.bold(KIND_TITLES[kind]));
    for (const item of items) {
      const status =
        item.status === "failed"
          ? chalk.red(
              // An error without an HTTP status was found in the file, before Creem's check.
              report.mode === "apply" || item.error?.status == null
                ? " FAILED"
                : " REFUSED by Creem",
            )
          : item.status === "done"
            ? " ✓"
            : item.status === "pending" && report.mode === "apply"
              ? chalk.yellow(" not written")
              : "";
      const changes =
        item.action === "update" && item.changes.length
          ? chalk.dim(` (${item.changes.join(", ")})`)
          : "";
      lines.push(`  ${MARKS[item.action]}  ${item.key}  ${item.name}${changes}${status}`);
      for (const warning of item.warnings)
        lines.push(chalk.yellow(`      ! ${warning.code}: ${warning.message}`));
      if (item.error) {
        lines.push(chalk.red(`      ✗ ${item.error.code}: ${item.error.message}`));
        if (item.error.hint) lines.push(chalk.dim(`        ${item.error.hint}`));
      }
    }
  }
  if (report.not_in_file.length) {
    lines.push(
      "",
      chalk.bold(`In the store, not in the file (${report.not_in_file.length}): left alone`),
    );
    for (const item of report.not_in_file)
      lines.push(
        chalk.dim(`  ${item.kind.replace("_", " ")} ${item.key ?? item.id} "${item.name}"`),
      );
  }
  return lines;
}

/** Prints a checked file as `validate` does: what an apply would change, and that nothing was written. */
function printCheck(context: CliContext, machine: boolean, checked: CheckedCatalogFile): void {
  const report = catalogFileReport(checked.plan.report, {
    file: checked.path,
    environment: context.environment(),
    mode: "validate",
    not_in_file: checked.notInFile,
  });
  if (machine) writeResult(context, report, "json");
  else {
    for (const line of catalogReportLines(report)) context.stdout(`${line}\n`);
    context.stdout(`\n${chalk.dim("Nothing was written.")}\n`);
  }
}

/** The error (exit 8) of a file whose entries the check refused; `consequence` says what that meant. */
function refusedError(refused: MigrationItem[], consequence: string): CliError {
  return new CliError(
    `${describeFailed(refused).replace("the plan can't write", "the file can't write")}; ${consequence}.`,
    MIGRATION_EXIT_CODES.validationFailed,
    "Correct what each failed entry's error says, then run the command again.",
  );
}

export async function validateCommand(command: Command, context: CliContext): Promise<void> {
  const machine = outputFormat(command) !== "table";
  const checked = await checkCatalogFile(command, context);
  printCheck(context, machine, checked);
  const refused = checked.plan.report.items.filter((item) => item.status === "failed");
  if (refused.length) throw refusedError(refused, "an apply would write nothing");
}

/** The writer's messages are worded for a migration; an apply reads them for a catalog file. */
const applyWording = (message: string) =>
  message
    .replace("The migration stopped", "The apply stopped")
    .replace("the migrator waits", "the CLI waits");

/**
 * ENG-4651: `creem catalog apply` (ADR catalog-as-code § 2.11). It writes
 * nothing when the check refuses an entry, and nothing when the catalog's
 * revision changed between the check and the first write: the check would no
 * longer describe what the writes do.
 */
export async function applyCommand(command: Command, context: CliContext): Promise<void> {
  const opts = command.optsWithGlobals();
  // A dry run of an apply is validate: the same check, report and exit codes.
  if (opts.dryRun === true) return validateCommand(command, context);
  const machine = outputFormat(command) !== "table";
  const checked = await checkCatalogFile(command, context, { revision: true });
  const { client, path, plan } = checked;
  const environment = context.environment();
  const applied = (report: MigrationReport) =>
    catalogFileReport(report, {
      file: path,
      environment,
      mode: "apply",
      not_in_file: checked.notInFile,
    });
  const print = (report: MigrationReport) => {
    if (machine) writeResult(context, applied(report), "json");
    else for (const line of catalogReportLines(applied(report))) context.stdout(`${line}\n`);
  };

  const refused = plan.report.items.filter((item) => item.status === "failed");
  if (refused.length) {
    printCheck(context, machine, checked);
    throw refusedError(refused, "nothing was written");
  }
  // The check leaves `pending` only what a write would change.
  const pending = plan.report.items.filter((item) => item.status === "pending");
  if (!pending.length) {
    if (machine) print(plan.report);
    else context.stdout(`The ${environment} store already matches ${path}: nothing to write.\n`);
    return;
  }

  if (!opts.yes) {
    if (!context.isTTY || machine) {
      printCheck(context, machine, checked);
      throw new CliError(
        "catalog apply writes to the store and requires --yes in non-interactive or machine-output mode.",
        MIGRATION_EXIT_CODES.usage,
        "Run it in a terminal to confirm, or add --yes. --dry-run only checks.",
      );
    }
    // What the question asks about, as validate shows it.
    const preview = catalogFileReport(plan.report, {
      file: path,
      environment,
      mode: "validate",
      not_in_file: checked.notInFile,
    });
    for (const line of catalogReportLines(preview)) context.stdout(`${line}\n`);
    const creates = pending.filter((item) => item.action === "create").length;
    const question = `Apply ${path} to the ${environment.toUpperCase()} store: create ${creates}, update ${pending.length - creates}?`;
    if (!(await context.confirm(question))) throw new CliError("Operation canceled.");
  }

  if ((await client.catalog.getRevision()).revision !== checked.revision)
    throw new CliError(
      "The store's catalog changed since the check, so nothing was written.",
      MIGRATION_EXIT_CODES.unexpected,
      "Run the command again: it checks the file against the catalog as it is now.",
    );

  if (!machine)
    context.stdout(chalk.dim(`Writing ${pending.length}… (each write runs as a dry run first)\n`));
  let report: MigrationReport;
  try {
    report = await executeMigration(client, plan, {
      files: {},
      delayMs: 100,
      secrets: [...context.secrets],
    });
  } catch (error) {
    if (error instanceof DryRunIgnoredError || error instanceof RateLimitWaitError) {
      // What the run wrote before it stopped.
      if (error.report) print(error.report);
      throw new CliError(
        applyWording(error.message),
        MIGRATION_EXIT_CODES.unexpected,
        error instanceof RateLimitWaitError
          ? `Run it again in ${Math.ceil(error.waitMs / 1000)} s: entries already written answer unchanged.`
          : "Check the Creem environment and API version, then run it again: entries already written answer unchanged.",
      );
    }
    throw error;
  }
  print(report);
  const failed = report.items.filter((item) => item.status === "failed");
  if (failed.length)
    throw new CliError(
      `${failed.length} of the file's entries failed (${failed.map((item) => item.key).join(", ")}). The entries written stay written; the next run finishes the rest.`,
      MIGRATION_EXIT_CODES.itemsFailed,
      "Correct what each failed entry's error says, then run the command again: entries already written answer unchanged.",
    );
}
