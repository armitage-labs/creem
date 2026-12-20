import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { format, resolveConfig } from "prettier";
import { normalizeSchema, operationList } from "./check-parity.mjs";

// Copies the input schemas of the commands that already exist from the OpenAPI
// contract into src/operation-manifest.json. The contract fully determines them,
// and parity:check fails while they differ. What needs a decision stays manual
// and stays a parity failure: commands for new operations, parameters that were
// added or removed, and flags.

const code = (value) => `\`${value}\``;

// What changed between two normalized schemas, one entry per field.
export function describeChanges(before = {}, after = {}, path = "") {
  if (isDeepStrictEqual(before, after)) return [];
  const changes = [];
  const was = before.properties ?? {};
  const is = after.properties ?? {};
  for (const name of new Set([...Object.keys(was), ...Object.keys(is)])) {
    const field = path + name;
    const wasRequired = before.required?.includes(name) ?? false;
    const isRequired = after.required?.includes(name) ?? false;
    if (!(name in was)) changes.push(`new ${code(field)}${isRequired ? " (required)" : ""}`);
    else if (!(name in is)) changes.push(`${code(field)} removed`);
    else {
      if (wasRequired !== isRequired)
        changes.push(`${code(field)} is now ${isRequired ? "required" : "optional"}`);
      changes.push(...describeChanges(was[name], is[name], `${field}.`));
    }
  }
  if (before.items && after.items)
    changes.push(...describeChanges(before.items, after.items, `${path.slice(0, -1)}[].`));
  const name = path ? code(path.slice(0, -1)) : "the input";
  if (before.type !== after.type)
    changes.push(`${name} is now ${code(after.type ?? "any")}, was ${code(before.type ?? "any")}`);
  const nested = ["type", "properties", "required", "items"];
  const limits = (schema) =>
    Object.fromEntries(Object.entries(schema).filter(([key]) => !nested.includes(key)));
  if (!isDeepStrictEqual(limits(before), limits(after)))
    changes.push(`${name} has new limits or values`);
  return changes;
}

// Updates the manifest in place and returns one { cliPath, changes } per changed command.
export function syncSchemas(manifest, spec) {
  const operations = new Map(operationList(spec).map((op) => [op.operationId, op]));
  const updated = [];
  for (const row of manifest) {
    const op = operations.get(row.operationId);
    if (!op) continue;
    const changes = [];
    for (const parameter of row.parameters) {
      const source = op.parameters?.find((p) => p.in === parameter.in && p.name === parameter.name);
      if (!source) continue;
      const schema = normalizeSchema(source.schema, spec);
      const required = !!source.required;
      if (parameter.required !== required)
        changes.push(
          `${code(parameter.cliFlagOrArgument)} is now ${required ? "required" : "optional"}`,
        );
      changes.push(...describeChanges(parameter.schema, schema, `${parameter.cliFlagOrArgument}.`));
      Object.assign(parameter, { required, schema });
    }
    const body = op.requestBody?.content?.["application/json"]?.schema;
    if (row.body && body) {
      const schema = normalizeSchema(body, spec);
      if (!isDeepStrictEqual(row.body.schema, schema)) {
        const described = describeChanges(row.body.schema, schema);
        changes.push(...(described.length ? described : ["only the order of fields changed"]));
        row.body.schema = schema;
      }
    }
    if (changes.length) updated.push({ cliPath: row.cliPath, changes });
  }
  return updated;
}

// Prints one Markdown line per changed command; the OpenAPI sync puts them into
// its pull request. Prints nothing and writes nothing when all schemas match.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const file = resolve(root, "src/operation-manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  const spec = JSON.parse(readFileSync(resolve(root, "../sdk/openapi.json"), "utf8"));
  const updated = syncSchemas(manifest, spec);
  if (updated.length) {
    const options = { ...(await resolveConfig(file)), filepath: file };
    writeFileSync(file, await format(JSON.stringify(manifest, null, 2), options));
  }
  for (const { cliPath, changes } of updated)
    console.log(`- ${code(`creem ${cliPath}`)}: ${changes.join("; ")}`);
}
