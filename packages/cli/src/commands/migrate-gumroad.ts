import chalk from "chalk";
import { password } from "@inquirer/prompts";
import { CliError } from "../lib/errors";
import { fromGumroad } from "../lib/migration/gumroad/map";
import {
  GumroadClient,
  fetchGumroadCatalog,
  type GumroadUser,
} from "../lib/migration/gumroad/source";
import { MIGRATION_EXIT_CODES } from "../lib/migration/report";
import type { MigrationSource } from "./migrate";

export const GUMROAD_SCOPE = "products, memberships, files and offer codes";

/** `creem migrate gumroad`: reads Gumroad with GETs only and writes nothing there. */
export const gumroad: MigrationSource = {
  name: "gumroad",
  title: "Gumroad",
  banner: "Gumroad → Creem",
  scope: GUMROAD_SCOPE,
  options: (command) =>
    command
      .option(
        "--gumroad-token <token>",
        "Gumroad access token (or GUMROAD_ACCESS_TOKEN; stays on this machine)",
      )
      .option("--include-archived", "Write unpublished Gumroad products as archived Creem products")
      .option(
        "--include-membership-codes",
        "Apply offer codes to memberships too, on every renewal (Gumroad's API doesn't answer a code's duration)",
      ),
  check(options, context) {
    if (
      !options.gumroadToken &&
      !process.env.GUMROAD_ACCESS_TOKEN &&
      (!context.isTTY || options.json)
    )
      throw new CliError(
        "Supply --gumroad-token or GUMROAD_ACCESS_TOKEN for non-interactive migration.",
        MIGRATION_EXIT_CODES.usage,
      );
  },
  async read({ context, options, print, downloadDir }) {
    let token = (options.gumroadToken as string | undefined) || process.env.GUMROAD_ACCESS_TOKEN;
    if (!token) {
      try {
        token = await password({
          message: "Enter your Gumroad access token:",
          validate: (value) => (value.length > 0 ? true : "Access token is required"),
        });
      } catch {
        throw new CliError("Migration canceled.");
      }
    }
    context.secrets.add(token);
    const client = new GumroadClient(token);
    let user: GumroadUser;
    try {
      user = await client.user();
    } catch (error) {
      throw new CliError(
        error instanceof Error ? error.message : "Could not validate the Gumroad token",
        MIGRATION_EXIT_CODES.auth,
        "Check --gumroad-token and Gumroad connectivity.",
      );
    }
    print(chalk.dim(`Gumroad account: ${user.name ?? ""} (${user.id ?? user.user_id ?? ""})`));
    print(chalk.dim("Reading the Gumroad catalog…"));
    const includeArchived = Boolean(options.includeArchived);
    const includeMembershipCodes = Boolean(options.includeMembershipCodes);
    const { objects, failures } = await fetchGumroadCatalog(client, {
      user,
      downloadDir,
      includeArchived,
    });
    return {
      plan: (catalog, adoption, now) =>
        fromGumroad(objects, catalog, { now, adoption, includeArchived, includeMembershipCodes }),
      failures,
      files: objects.fileDigests,
    };
  },
};
