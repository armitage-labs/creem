import { existsSync, readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseDocument } from "yaml";
import { CliError } from "../errors";
import { CATALOG_FILE_NAME } from "./file";

/**
 * ENG-4670: where the catalog file is, and its content as JSON text. The file
 * is `creem.catalog.json`, or a TypeScript or JavaScript module whose default
 * export is the same object. A module is run only to read that object, and
 * what it exports goes through the same checks as the JSON file.
 */

const MODULE_EXTENSIONS = [".ts", ".mts", ".js", ".mjs"];
const YAML_EXTENSIONS = [".yaml", ".yml"];
/** The names looked for without --file, JSON first. */
export const CATALOG_FILE_NAMES = [
  CATALOG_FILE_NAME,
  ...[...YAML_EXTENSIONS, ...MODULE_EXTENSIONS].map((extension) =>
    CATALOG_FILE_NAME.replace(/\.json$/, extension),
  ),
];

export const isCatalogModule = (path: string): boolean => MODULE_EXTENSIONS.includes(extname(path));
export const isCatalogYaml = (path: string): boolean => YAML_EXTENSIONS.includes(extname(path));

/**
 * YAML as the JSON text of the same object. The core schema reads only what
 * JSON has, so a date stays the string it was written as; a key used twice
 * and a syntax error are refused with their line.
 */
function yamlToJson(path: string): string {
  const document = parseDocument(readFileSync(path, "utf8"), { schema: "core", merge: false });
  const refuse = (problems: string[]): never => {
    throw new CliError(
      `${path} is not valid YAML. Nothing was sent.\n${problems.map((p) => `  ${p}`).join("\n")}`,
      2,
      "Correct the file and run the command again.",
    );
  };
  if (document.errors.length) refuse(document.errors.map((error) => error.message));
  try {
    return JSON.stringify(document.toJS() ?? null);
  } catch (error) {
    // An alias that contains itself has no JSON form.
    return refuse([error instanceof Error ? error.message : String(error)]);
  }
}

/**
 * The file a command reads: `--file`, or the one catalog file of the working
 * directory. Two of them is an error, never a silent pick: they could differ.
 */
export function resolveCatalogPath(file: string | undefined, cwd = process.cwd()): string {
  if (file !== undefined) {
    const path = resolve(cwd, file);
    if (!existsSync(path))
      throw new CliError(
        `${path} does not exist.`,
        2,
        "Run `creem catalog init` to write it from the store, or correct --file <path>.",
      );
    return path;
  }
  const found = CATALOG_FILE_NAMES.map((name) => resolve(cwd, name)).filter((path) =>
    existsSync(path),
  );
  if (!found.length)
    throw new CliError(
      `There is no ${CATALOG_FILE_NAME} in ${cwd}.`,
      2,
      "Run `creem catalog init` to write it from the store, or pass --file <path>.",
    );
  if (found.length > 1)
    throw new CliError(
      `There is more than one catalog file in ${cwd}: ${found.map((path) => path.slice(cwd.length + 1)).join(", ")}.`,
      2,
      "Pass --file <path> to say which one, or keep only one.",
    );
  return found[0];
}

const codeOf = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code)
    : undefined;

/**
 * The file's content as JSON text. A module is imported and its default
 * export serialized, so a value JSON can't carry (a function, `undefined`) is
 * dropped as `JSON.stringify` drops it, and the checks see what would be sent.
 */
export async function readCatalogText(path: string): Promise<string> {
  if (isCatalogYaml(path)) return yamlToJson(path);
  if (!isCatalogModule(path)) return readFileSync(path, "utf8");
  let loaded: unknown;
  try {
    loaded = await import(pathToFileURL(path).href);
  } catch (error) {
    if (codeOf(error) === "ERR_UNKNOWN_FILE_EXTENSION")
      throw new CliError(
        `This Node.js (${process.version}) can't load ${path}: it runs TypeScript files from version 22.18.`,
        2,
        `Update Node.js, or keep the catalog in ${CATALOG_FILE_NAME} or a .mjs file.`,
      );
    // A globally installed CLI is not on the file's module path.
    if (codeOf(error) === "ERR_MODULE_NOT_FOUND" && String(error).includes("@creem_io/cli"))
      throw new CliError(
        `${path} imports @creem_io/cli, which is not installed in its project. Nothing was sent.`,
        2,
        "Run `npm install --save-dev @creem_io/cli` in the project, then run the command again.",
      );
    throw new CliError(
      `${path} could not be loaded. Nothing was sent.\n  ${error instanceof Error ? error.message : String(error)}`,
      2,
      "Correct the file and run the command again.",
    );
  }
  const module = loaded as { default?: unknown };
  // A CommonJS file loaded through import() holds its exports under `default`.
  let catalog = module.default;
  if (typeof catalog === "object" && catalog !== null && "default" in catalog)
    catalog = (catalog as { default: unknown }).default;
  catalog = await catalog;
  if (typeof catalog !== "object" || catalog === null || Array.isArray(catalog))
    throw new CliError(
      `${path} has no catalog as its default export. Nothing was sent.`,
      2,
      "Export the catalog object: `export default defineCatalog({ version: 1, … })`.",
    );
  return JSON.stringify(catalog);
}
