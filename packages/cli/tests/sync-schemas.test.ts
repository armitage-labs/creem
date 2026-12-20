import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createProgram } from "../src/program";
import { operationManifest } from "../src/operation-manifest";
import { checkParity } from "../scripts/check-parity.mjs";
import { describeChanges, syncSchemas } from "../scripts/sync-schemas.mjs";

const spec = JSON.parse(readFileSync("../sdk/openapi.json", "utf8"));
const copy = () => structuredClone(operationManifest);

it("changes nothing while the manifest matches the contract", () => {
  const manifest = copy();
  expect(syncSchemas(manifest, spec)).toEqual([]);
  expect(manifest).toEqual(operationManifest);
});

it("repairs request-body drift, so parity passes again", () => {
  const manifest = copy();
  const changed = structuredClone(spec);
  const body = changed.components.schemas.CreateSplitRequestEntity;
  body.properties.new_field = { type: "string" };
  body.required = body.required.filter((name: string) => name !== "type");
  const program = createProgram();
  expect(() => checkParity({ manifest, spec: changed, program })).toThrow("sync-schemas.mjs");

  expect(syncSchemas(manifest, changed)).toEqual([
    {
      cliPath: "splits create",
      changes: ["`type` is now optional", "new `newField`"],
    },
  ]);
  expect(() => checkParity({ manifest, spec: changed, program })).not.toThrow();
  expect(syncSchemas(manifest, changed)).toEqual([]);
});

it("updates the schema of a known parameter, but adds no new one", () => {
  const manifest = copy();
  const changed = structuredClone(spec);
  const { parameters } = changed.paths["/v1/products/search"].get;
  const page = parameters.find((p: { name: string }) => p.name === "page_number");
  page.required = true;
  page.schema = { type: "integer" };
  parameters.push({ name: "new_input", in: "query", schema: { type: "string" } });

  const [{ cliPath, changes }] = syncSchemas(manifest, changed);
  expect(cliPath).toBe("products list");
  expect(changes).toEqual(["`--page` is now required", "`--page` is now `integer`, was `number`"]);
  expect(() => checkParity({ manifest, spec: changed, program: createProgram() })).toThrow(
    "parameter drift",
  );
});

it("leaves new and removed operations to the parity check", () => {
  const manifest = copy();
  const changed = structuredClone(spec);
  changed.paths["/v1/new"] = { post: { operationId: "createNew" } };
  delete changed.paths["/v1/products/search"];
  expect(syncSchemas(manifest, changed)).toEqual([]);
  expect(manifest).toEqual(operationManifest);
});

it("parity refuses a flag whose field the sync removed from the body", () => {
  const manifest = copy();
  const changed = structuredClone(spec);
  const body = changed.components.schemas.CreateCheckoutRequest;
  delete body.properties.discount_code;
  expect(syncSchemas(manifest, changed)).toEqual([
    { cliPath: "checkouts create", changes: ["`discountCode` removed"] },
  ]);
  expect(() => checkParity({ manifest, spec: changed, program: createProgram() })).toThrow(
    "--discount sets discountCode, which is not in the request body",
  );
});

it("names changes in nested objects and lists", () => {
  const list = (fields: object) => ({
    properties: { items: { type: "array", items: { properties: fields } } },
  });
  expect(
    describeChanges(
      list({ amount: { type: "number" } }),
      list({ amount: { type: "integer" }, externalId: { type: "string" } }),
    ),
  ).toEqual(["`items[].amount` is now `integer`, was `number`", "new `items[].externalId`"]);
});
