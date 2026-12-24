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
import { describeFailed, MIGRATION_EXIT_CODES } from "../lib/migration/report";
import {
  checkMigration,
  CreemCheckError,
  DryRunIgnoredError,
  RateLimitWaitError,
} from "../lib/migration/writer";
import { outputFormat } from "./resource";
import { writeResult } from "../utils/results";

/**
 * ENG-4650: `creem catalog validate` checks a catalog file against the store
 * and shows what an apply would change (ADR catalog-as-code § 2.11). It sends
 * `POST /v1/catalog/validate` and dry runs only.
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
}

/**
 * Reads the file (exit 2 when it isn't a valid catalog file, before any
 * request), reads the store's catalog, and checks every entry with Creem.
 */
export async function checkCatalogFile(
  command: Command,
  context: CliContext,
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
  return { client, path, plan, notInFile: planned.notInFile };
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

export async function validateCommand(command: Command, context: CliContext): Promise<void> {
  const machine = outputFormat(command) !== "table";
  const { path, plan, notInFile } = await checkCatalogFile(command, context);
  const report = catalogFileReport(plan.report, {
    file: path,
    environment: context.environment(),
    mode: "validate",
    not_in_file: notInFile,
  });
  if (machine) writeResult(context, report, "json");
  else {
    for (const line of catalogReportLines(report)) context.stdout(`${line}\n`);
    context.stdout(`\n${chalk.dim("Nothing was written.")}\n`);
  }
  const refused = plan.report.items.filter((item) => item.status === "failed");
  if (refused.length)
    throw new CliError(
      `${describeFailed(refused).replace("the plan can't write", "the file can't write")}; an apply would write nothing.`,
      MIGRATION_EXIT_CODES.validationFailed,
      "Correct what each failed entry's error says, then run the command again.",
    );
}
