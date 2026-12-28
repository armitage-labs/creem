import chalk from "chalk";
import { password } from "@inquirer/prompts";
import { CliError } from "../lib/errors";
import { fromDodo } from "../lib/migration/dodo/map";
import {
  DODO_HOSTS,
  DodoApiError,
  DodoClient,
  fetchDodoCatalog,
  type DodoBusiness,
  type DodoMode,
} from "../lib/migration/dodo/source";
import { MIGRATION_EXIT_CODES } from "../lib/migration/report";
import type { MigrationSource } from "./migrate";

export const DODO_SCOPE = "meters, products, product groups, files and discounts";

const AUTH_HINT = "Check --dodo-api-key, its read permissions and --dodo-mode.";

/** `creem migrate dodo`: a Dodo Payments catalog, read with GET requests only. */
export const dodo: MigrationSource = {
  name: "dodo",
  title: "Dodo Payments",
  banner: "Dodo Payments → CREEM",
  scope: DODO_SCOPE,
  meters: true,
  options: (command) =>
    command
      .option(
        "--dodo-api-key <key>",
        "Dodo Payments API key (or DODO_PAYMENTS_API_KEY; stays on this machine)",
      )
      .option("--dodo-mode <mode>", "Dodo Payments mode of the key: test or live", "live")
      .option(
        "--include-archived",
        "Write archived Dodo Payments products as archived CREEM products",
      ),
  check(options, context) {
    if (!Object.hasOwn(DODO_HOSTS, String(options.dodoMode)))
      throw new CliError(
        `--dodo-mode takes test or live, not "${String(options.dodoMode)}".`,
        MIGRATION_EXIT_CODES.usage,
      );
    if (
      !options.dodoApiKey &&
      !process.env.DODO_PAYMENTS_API_KEY &&
      (!context.isTTY || options.json)
    )
      throw new CliError(
        "Supply --dodo-api-key or DODO_PAYMENTS_API_KEY for non-interactive migration.",
        MIGRATION_EXIT_CODES.usage,
      );
  },
  async read({ context, options, print, downloadDir }) {
    // `check` refused a missing key outside a terminal.
    let key = (options.dodoApiKey as string | undefined) || process.env.DODO_PAYMENTS_API_KEY;
    if (!key) {
      try {
        key = await password({
          message: "Enter your Dodo Payments API key:",
          validate: (value) => (value.length > 0 ? true : "API key is required"),
        });
      } catch {
        throw new CliError("Migration canceled.");
      }
    }
    context.secrets.add(key);
    const mode = options.dodoMode as DodoMode;
    const creemMode = context.environment();
    if (creemMode !== mode)
      context.stderr(
        `${chalk.yellow("Warning:")} the Dodo Payments key is read in ${mode} mode and the CREEM key is a ${creemMode} key. Dry-run a Dodo Payments test-mode catalog into a CREEM test store first.\n`,
      );
    const client = new DodoClient(key, { mode });
    let business: DodoBusiness;
    try {
      business = await client.business();
    } catch (error) {
      if (error instanceof DodoApiError && error.status === 404)
        business = { business_id: "", business_name: null };
      else
        throw new CliError(
          error instanceof Error ? error.message : "Could not validate the Dodo Payments key",
          MIGRATION_EXIT_CODES.auth,
          AUTH_HINT,
        );
    }
    if (business.live_mode !== undefined && business.live_mode !== (mode === "live"))
      throw new CliError(
        `The key is a ${business.live_mode ? "live" : "test"} mode key, and --dodo-mode is ${mode}.`,
        MIGRATION_EXIT_CODES.usage,
        `Pass --dodo-mode ${business.live_mode ? "live" : "test"}, or a ${mode} mode key.`,
      );
    if (business.business_id)
      print(
        chalk.dim(
          `Dodo Payments business: ${business.business_name ?? business.business_id} (${business.business_id}, ${mode} mode)`,
        ),
      );
    print(chalk.dim("Reading the Dodo Payments catalog…"));
    const includeArchived = Boolean(options.includeArchived);
    const { objects, failures } = await fetchDodoCatalog(client, {
      includeArchived,
      downloadDir,
      business,
    });
    return {
      plan: (catalog, adoption, now) =>
        fromDodo(objects, catalog, { now, adoption, includeArchived }),
      failures,
      files: objects.fileDigests,
    };
  },
};
