import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sdkFile = "packages/sdk/openapi.json";
const docsFile = "packages/docs/api-reference/openapi.json";
const manifestFile = "packages/cli/src/operation-manifest.json";

export const operationList = (spec) =>
  Object.entries(spec.paths).flatMap(([path, item]) =>
    Object.entries(item)
      .filter(([, op]) => op && typeof op === "object" && op.operationId)
      .map(([method, op]) => ({ ...op, endpoint: `${method.toUpperCase()} ${path}` })),
  );

function inventoryDifference(actual, expected, label, describe = (id) => id) {
  return [...new Set([...actual, ...expected])].sort().flatMap((id) => {
    const found = actual.filter((value) => value === id).length;
    const wanted = expected.filter((value) => value === id).length;
    if (found === wanted) return [];
    const counts =
      found > 1 || wanted > 1 ? ` (expected ${wanted} occurrences; found ${found})` : "";
    return [`${found < wanted ? "Missing from" : "Extra in"} ${label}: ${describe(id)}${counts}`];
  });
}

function parityError(file, lines) {
  const error = new Error(lines.join("\n"));
  error.file = file;
  return error;
}

export function checkOpenApiSync(sdkText, docsText) {
  if (sdkText === docsText) return;
  const sdk = JSON.parse(sdkText);
  const docs = JSON.parse(docsText);
  const expected = operationList(sdk);
  const actual = operationList(docs);
  const describe = (id) => {
    const op =
      expected.find((op) => op.operationId === id) ?? actual.find((op) => op.operationId === id);
    return `${id} (${op.endpoint})`;
  };
  const differences = inventoryDifference(
    actual.map((op) => op.operationId),
    expected.map((op) => op.operationId),
    docsFile,
    describe,
  );
  throw parityError(docsFile, [
    "SDK/docs OpenAPI drift",
    `Source: ${sdkFile} (${expected.length} operations)`,
    `Copy: ${docsFile} (${actual.length} operations)`,
    ...differences,
    isDeepStrictEqual(sdk, docs)
      ? "The parsed JSON is identical; only formatting or key order differs. Byte-for-byte synchronization is required."
      : "The parsed JSON differs. Operation counts alone do not cover schema, parameter, or metadata changes.",
    `Inspect: git diff --no-index ${docsFile} ${sdkFile}`,
    "Fix: run pnpm gen:sdk from the repository root and commit the generated SDK and docs copy.",
  ]);
}

export function reportFailure(
  error,
  {
    github = process.env.GITHUB_ACTIONS === "true",
    summary = process.env.GITHUB_STEP_SUMMARY,
    write = console.error,
  } = {},
) {
  const message = error.message ?? String(error);
  write(message);
  if (github) {
    const escape = (value) =>
      value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
    const file = escape(error.file ?? "packages/cli/scripts/check-parity.mjs")
      .replaceAll(":", "%3A")
      .replaceAll(",", "%2C");
    write(`::error file=${file},title=CLI parity failed::${escape(message)}`);
  }
  if (summary) {
    const html = message.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    appendFileSync(summary, `### CLI parity failed\n\n<pre>${html}</pre>\n\n`);
  }
}
const camel = (s) =>
  s[0].toLowerCase() + s.slice(1).replace(/[-_]([a-zA-Z])/g, (_, c) => c.toUpperCase());
export function normalizeSchema(schema, spec) {
  if (schema.$ref)
    schema = {
      ...spec.components.schemas[schema.$ref.split("/").at(-1)],
      ...Object.fromEntries(Object.entries(schema).filter(([k]) => k !== "$ref")),
    };
  for (const child of schema.allOf ?? []) schema = { ...schema, ...normalizeSchema(child, spec) };
  const out = Object.fromEntries(
    Object.entries(schema).filter(([k]) =>
      ["type", "enum", "format", "minimum", "maximum", "nullable", "additionalProperties"].includes(
        k,
      ),
    ),
  );
  if (schema.properties) {
    out.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([k, v]) => [camel(k), normalizeSchema(v, spec)]),
    );
    out.required = (schema.required ?? []).map(camel);
  }
  if (schema.items) out.items = normalizeSchema(schema.items, spec);
  return out;
}
// Speakeasy lowercases resource file names (customercredits.ts, productgroups.ts),
// so the group a method is called through comes from the client's accessor in
// sdk.ts (`get productGroups(): ProductGroups`), matched by class name.
export function sdkMethodList(files, sdkSource) {
  const groups = new Map(
    [...sdkSource.matchAll(/\bget (\w+)\(\): (\w+) \{/g)].map(([, getter, cls]) => [cls, getter]),
  );
  return files.flatMap(({ name, source }) => {
    const cls = source.match(/\bexport class (\w+)/)?.[1];
    const group = groups.get(cls) ?? name.replace(".ts", "");
    return [...source.matchAll(/\basync (\w+)\(/g)].map((m) => `${group}.${m[1]}`);
  });
}
export function checkParity({
  spec,
  manifest,
  program,
  sdkMethods,
  handlerSources,
  strict = true,
  docs,
} = {}) {
  spec ??= JSON.parse(readFileSync(resolve(root, "../sdk/openapi.json"), "utf8"));
  manifest ??= JSON.parse(readFileSync(resolve(root, "src/operation-manifest.json"), "utf8"));
  program ??= require("../dist/program.js").createProgram();
  const sdkDir = resolve(root, "../sdk/src/sdk");
  const methods =
    sdkMethods ??
    sdkMethodList(
      readdirSync(sdkDir)
        .filter((f) => f.endsWith(".ts"))
        .map((name) => ({ name, source: readFileSync(resolve(sdkDir, name), "utf8") })),
      readFileSync(resolve(sdkDir, "sdk.ts"), "utf8"),
    );
  const sources =
    handlerSources ??
    readdirSync(resolve(root, "src/commands/operations"))
      .filter((f) => f.endsWith(".ts"))
      .map((f) => readFileSync(resolve(root, "src/commands/operations", f), "utf8"))
      .join("\n");
  const operations = operationList(spec);
  assert.equal(
    new Set(manifest.map((r) => r.operationId)).size,
    manifest.length,
    "Duplicate operation mapping",
  );
  assert.equal(
    new Set(manifest.map((r) => r.sdkMethod)).size,
    manifest.length,
    "Duplicate SDK mapping",
  );
  assert.equal(
    new Set(manifest.map((r) => r.cliPath)).size,
    manifest.length,
    "Duplicate CLI mapping",
  );
  const operationDrift = inventoryDifference(
    manifest.map((r) => r.operationId),
    operations.map((o) => o.operationId),
    manifestFile,
    (id) => {
      const op = operations.find((op) => op.operationId === id);
      return op ? `${id} (${op.endpoint})` : id;
    },
  );
  if (operationDrift.length)
    throw parityError(manifestFile, [
      "OpenAPI/manifest operation drift",
      `${sdkFile}: ${operations.length} operations; ${manifestFile}: ${manifest.length} operations.`,
      ...operationDrift,
      "Fix: regenerate the SDK with pnpm gen:sdk, then update the CLI manifest, SDK handlers, commands, tests and reference for the changed operations.",
      "Run node packages/cli/scripts/sync-reference.mjs, then pnpm --filter @creem_io/cli parity:check --strict.",
    ]);
  const methodDrift = inventoryDifference(
    manifest.map((r) => r.sdkMethod),
    methods,
    manifestFile,
  );
  if (methodDrift.length)
    throw parityError(manifestFile, [
      "SDK/manifest method drift",
      ...methodDrift,
      "Fix: regenerate the SDK with pnpm gen:sdk and synchronize CLI mappings and handlers with packages/sdk/src/sdk.",
    ]);
  for (const row of manifest) {
    assert.equal(
      row.disposition,
      "implemented",
      `${row.operationId}: ${strict ? "strict parity requires implementation" : "no exclusions or planned operations are authorized for this baseline"}`,
    );
    const op = operations.find((o) => o.operationId === row.operationId);
    assert.deepEqual(
      row.parameters.map((p) => `${p.in}:${p.name}`).sort(),
      (op.parameters ?? []).map((p) => `${p.in}:${p.name}`).sort(),
      `${row.operationId}: parameter drift`,
    );
    let cmd = program;
    for (const part of row.cliPath.split(" ")) {
      cmd = cmd.commands.find((c) => c.name() === part);
      assert.ok(cmd, `Missing CLI path: ${row.cliPath}`);
    }
    assert.ok(cmd._actionHandler, `No action: ${row.cliPath}`);
    const handler = sources.match(
      new RegExp(`${row.operationId}: ([\\s\\S]*?)(?=\\n  \\w+:|\\n};)`),
    )?.[1];
    assert.ok(handler, `${row.operationId}: missing SDK handler`);
    const calls = [...handler.matchAll(/return client\.(\w+\.\w+)\(/g)].map((match) => match[1]);
    assert.deepEqual(calls, [row.sdkMethod], `${row.operationId}: incorrect SDK handler`);
    assert.equal(
      new Set(row.parameters.map((p) => p.cliFlagOrArgument)).size,
      row.parameters.length,
      `${row.operationId}: duplicate CLI parameter mapping`,
    );
    for (const p of row.parameters) {
      const param = op.parameters.find((v) => v.in === p.in && v.name === p.name);
      assert.equal(p.sdkName, camel(p.name), `${row.operationId}: parameter SDK name`);
      assert.equal(p.required, !!param.required, `${row.operationId}: parameter required`);
      assert.deepEqual(
        p.schema,
        normalizeSchema(param.schema, spec),
        `${row.operationId}: parameter schema drift`,
      );
      assert.ok(
        p.cliFlagOrArgument.startsWith("--")
          ? cmd.options.some((o) => o.long === p.cliFlagOrArgument)
          : cmd.registeredArguments.length,
        `${row.operationId}: unmapped input ${p.name}`,
      );
    }
    const body = op.requestBody?.content?.["application/json"]?.schema;
    assert.equal(!!row.body, !!body, `${row.operationId}: body drift`);
    if (body) {
      assert.ok(
        row.body.viaData && cmd.options.some((o) => o.long === "--data"),
        `${row.operationId}: missing --data`,
      );
      assert.deepEqual(
        row.body.schema,
        normalizeSchema(body, spec),
        `${row.operationId}: request-body schema drift. Fix: node packages/cli/scripts/sync-schemas.mjs`,
      );
      for (const [field, flag] of Object.entries(row.body.primaryFlags)) {
        assert.ok(
          cmd.options.some((o) => o.long === flag),
          `${row.operationId}: missing body flag ${flag}`,
        );
        // sync-schemas.mjs drops a removed field from the schema, not its flag.
        assert.ok(
          Object.hasOwn(row.body.schema.properties ?? {}, field.split(".")[0]),
          `${row.operationId}: ${flag} sets ${field}, which is not in the request body`,
        );
      }
    }
    if (row.pagination !== "none")
      assert.ok(
        cmd.options.some((o) => o.long === "--all"),
        `${row.operationId}: missing --all`,
      );
  }
  if (docs)
    for (const row of manifest)
      assert.ok(
        docs.includes("`creem " + row.cliPath + "`"),
        `Documentation missing ${row.cliPath}`,
      );
  return { operations: operations.length, implemented: manifest.length };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let failed = false;
  let report;
  for (const check of [
    () =>
      checkOpenApiSync(
        readFileSync(resolve(root, "../sdk/openapi.json"), "utf8"),
        readFileSync(resolve(root, "../docs/api-reference/openapi.json"), "utf8"),
      ),
    () => {
      report = checkParity({
        strict: process.argv.includes("--strict"),
        docs: readFileSync(resolve(root, "../docs/snippets/cli-reference.mdx"), "utf8"),
      });
    },
  ]) {
    try {
      check();
    } catch (error) {
      failed = true;
      reportFailure(error);
    }
  }
  if (failed) process.exitCode = 1;
  else
    console.log(
      `CLI parity: ${report.implemented}/${report.operations} operations (100%); all parameters, request bodies, handlers and documented commands covered.`,
    );
}
