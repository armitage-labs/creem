import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { format, resolveConfig } from "prettier";

// Writes schemas/creem.catalog.schema.json, the JSON Schema of the catalog file
// (creem.catalog.json), from the OpenAPI contract. An entry of the file is the
// request body of its kind's create call, so the contract fully determines the
// entry schemas: nothing here lists a field. Editors read the schema through
// the file's `$schema` line; the CLI itself checks a file with the SDK.

// Same value as CATALOG_SCHEMA_URL in src/lib/catalog/file.ts; a test holds them together.
export const CATALOG_SCHEMA_URL =
  "https://unpkg.com/@creem_io/cli/schemas/creem.catalog.schema.json";
const CATALOG_FILE_VERSION = 1;

// The file's sections, in the order `init` writes them, with the call whose
// request body an entry is.
const SECTIONS = [
  { name: "meters", path: "/v1/meters", items: "Meters" },
  { name: "products", path: "/v1/products", items: "Products" },
  { name: "product_groups", path: "/v1/product-groups", items: "Product groups" },
  { name: "discounts", path: "/v1/discounts", items: "Discounts" },
];

const COMPONENTS = "#/components/schemas/";
// OpenAPI keywords that JSON Schema does not have. `nullable` and `example` are converted below.
const OPENAPI_ONLY = new Set(["discriminator", "xml", "externalDocs"]);
// Keywords whose value is data, not a schema.
const DATA = new Set(["enum", "const", "default", "examples", "required"]);
const COMPOSITIONS = ["allOf", "oneOf", "anyOf"];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const componentOf = (ref) => {
  if (!ref.startsWith(COMPONENTS)) throw new Error(`Unsupported $ref in the contract: ${ref}`);
  return ref.slice(COMPONENTS.length);
};

/**
 * One OpenAPI 3.0 schema as JSON Schema 2020-12. `found` collects the
 * components it refers to; `open` collects the ones that must keep accepting
 * unknown fields.
 */
function convert(node, found, open, keepOpen = false) {
  if (!isObject(node)) return node;
  // Members of an `allOf` that adds fields describe one object together, so
  // none of them can refuse the fields of the others.
  const merges = Array.isArray(node.allOf) && (node.allOf.length > 1 || "properties" in node);
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (OPENAPI_ONLY.has(key) || key === "nullable" || key.startsWith("x-")) continue;
    if (key === "$ref") {
      const name = componentOf(value);
      found.add(name);
      if (keepOpen) open.add(name);
      out.$ref = `#/$defs/${name}`;
    } else if (key === "example") out.examples = [value];
    else if (DATA.has(key)) out[key] = value;
    else if (key === "properties")
      out.properties = Object.fromEntries(
        Object.entries(value).map(([name, schema]) => [name, convert(schema, found, open)]),
      );
    else if (COMPOSITIONS.includes(key))
      out[key] = value.map((member) =>
        convert(member, found, open, key === "allOf" ? merges : keepOpen),
      );
    else out[key] = isObject(value) ? convert(value, found, open) : value;
  }

  if (node.nullable === true) {
    // The contract writes "only null" as a nullable type with `enum: [null]`.
    if (isDeepStrictEqual(out.enum, [null])) {
      const { description, examples } = out;
      return { ...(description && { description }), ...(examples && { examples }), type: "null" };
    }
    if (typeof out.type !== "string") return { anyOf: [out, { type: "null" }] };
    out.type = [out.type, "null"];
    if (out.enum) out.enum = [...out.enum, null];
  }

  // A field the request does not have is a mistake in a catalog file. A free
  // map (`metadata`) declares no properties and sets `additionalProperties`
  // itself, so it stays as the contract has it.
  const composed = COMPOSITIONS.some((key) => key in out);
  if (out.properties && !("additionalProperties" in out) && !composed && !keepOpen)
    out.additionalProperties = false;
  return out;
}

/** The schema document of the catalog file for this contract. */
export function buildCatalogSchema(spec) {
  if (!/^3\.0\./.test(spec.openapi ?? ""))
    throw new Error(`The converter reads OpenAPI 3.0; the contract is ${spec.openapi}.`);
  const found = new Set();
  const open = new Set();
  const sections = SECTIONS.map((section) => {
    const body = spec.paths[section.path]?.post?.requestBody?.content?.["application/json"]?.schema;
    if (!body?.$ref) throw new Error(`POST ${section.path} has no request body schema.`);
    return [
      section.name,
      {
        description: `${section.items}. An entry is the request body of \`POST ${section.path}\`, with \`external_id\` required.`,
        type: "array",
        items: {
          type: "object",
          ...convert(body, found, open),
          required: ["external_id"],
          // The CLI refuses a blank key.
          properties: { external_id: { type: "string", pattern: "\\S" } },
        },
      },
    ];
  });

  // A component can name others, so convert until no new one turns up.
  const converted = new Map();
  for (let pending = [...found]; pending.length; ) {
    for (const name of pending) {
      const component = spec.components.schemas[name];
      if (!component) throw new Error(`The contract has no schema ${name}.`);
      converted.set(name, component);
      convert(component, found, open);
    }
    pending = [...found].filter((name) => !converted.has(name));
  }
  const $defs = Object.fromEntries(
    [...converted]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, component]) => [name, convert(component, found, open, open.has(name))]),
  );

  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: CATALOG_SCHEMA_URL,
    $comment:
      "Generated from the API contract by packages/cli/scripts/sync-catalog-schema.mjs. Do not edit.",
    title: "Creem catalog file",
    description:
      "A store's catalog in `creem.catalog.json`: meters, products, product groups and discounts. Each entry is the request body that creates or updates the item through the API, matched to the store's item by its `external_id`.",
    type: "object",
    additionalProperties: false,
    required: ["version"],
    properties: {
      $schema: {
        description:
          "The address of this schema. Editors use it to complete and check the file; the CLI ignores it.",
        type: "string",
      },
      version: {
        description: `The version of the file format. Always ${CATALOG_FILE_VERSION}.`,
        const: CATALOG_FILE_VERSION,
      },
      ...Object.fromEntries(sections),
    },
    $defs,
  };
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const catalogSchemaFile = resolve(root, "schemas/creem.catalog.schema.json");

/** The file's text, formatted as the repository formats JSON. */
export async function renderCatalogSchema(spec) {
  const options = { ...(await resolveConfig(catalogSchemaFile)), filepath: catalogSchemaFile };
  return format(JSON.stringify(buildCatalogSchema(spec), null, 2), options);
}

// Writes the file, or with --check fails when the committed file differs.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const spec = JSON.parse(readFileSync(resolve(root, "../sdk/openapi.json"), "utf8"));
  const content = await renderCatalogSchema(spec);
  if (process.argv.includes("--check")) {
    const committed = existsSync(catalogSchemaFile) ? readFileSync(catalogSchemaFile, "utf8") : "";
    if (committed !== content) {
      console.error(
        "packages/cli/schemas/creem.catalog.schema.json is stale: it differs from what packages/sdk/openapi.json generates.\nFix: run node packages/cli/scripts/sync-catalog-schema.mjs and commit the file.",
      );
      process.exit(1);
    }
  } else {
    mkdirSync(dirname(catalogSchemaFile), { recursive: true });
    writeFileSync(catalogSchemaFile, content);
  }
}
