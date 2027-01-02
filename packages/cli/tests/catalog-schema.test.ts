import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import * as components from "creem/models/components";
import {
  CATALOG_FILE_VERSION,
  CATALOG_SCHEMA_URL,
  catalogFileFrom,
  serializeCatalogFile,
} from "../src/lib/catalog/file";
import { CatalogFileError, parseCatalogFile } from "../src/lib/catalog/file-plan";
import type { CreemCatalog } from "../src/lib/migration/catalog";
import {
  buildCatalogSchema,
  catalogSchemaFile,
  renderCatalogSchema,
} from "../scripts/sync-catalog-schema.mjs";
import { productJson } from "./migrate-fixtures";
import { discountJson, featureJson, meterJson, productGroupJson } from "./promote-fixtures";

/**
 * ENG-4669: the catalog file's JSON Schema is generated from the API contract.
 * Editors read it through the file's `$schema` line; the CLI checks a file
 * with the SDK, so the two must agree on what a valid file is.
 */

type Json = Record<string, unknown>;
const spec = JSON.parse(readFileSync("../sdk/openapi.json", "utf8"));
const committed = readFileSync(catalogSchemaFile, "utf8");
const schema = JSON.parse(committed);

// Strict, so a keyword that is not JSON Schema fails the compile.
const ajv = new Ajv2020({ allErrors: true, strict: true });
ajv.addFormat("date-time", /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/i);
const validate = ajv.compile(schema);
/** What the schema says is wrong, as `<path> <keyword>`; empty when the file is valid. */
const schemaErrors = (file: unknown): string[] =>
  validate(file) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.keyword}`);
const cliProblems = (file: unknown): string[] => {
  try {
    parseCatalogFile(JSON.stringify(file));
  } catch (error) {
    if (error instanceof CatalogFileError) return error.problems.map((p) => p.path);
    throw error;
  }
  return [];
};

const store = (): CreemCatalog => ({
  meters: [
    components.MeterApiResponseDto$inboundSchema.parse(
      meterJson("mtr_1", { external_id: "api-calls", name: "API calls", event_name: "api.call" }),
    ),
  ],
  products: [
    components.ProductEntity$inboundSchema.parse(
      productJson("prod_1", {
        external_id: "pro-monthly",
        name: "Pro",
        usage_prices: [
          {
            id: "up_1",
            meter_id: "mtr_1",
            unit_price: 0.002,
            free_allowance: 1000,
            cap: null,
            settlement_mode: "postpaid",
            target_account: "shared",
            target_account_name: null,
            trial_usage_mode: "free",
          },
        ],
        features: [
          featureJson("feat_1", "licenseKey", "License", { external_id: "license" }),
          featureJson("feat_2", "custom", "Welcome"),
          featureJson("feat_3", "customerCredits", "Credits", { external_id: "credits" }),
        ],
      }),
    ),
    components.ProductEntity$inboundSchema.parse(productJson("prod_2", { name: "No key" })),
  ],
  productGroups: [
    components.ProductGroupEntity$inboundSchema.parse(
      productGroupJson("pg_1", {
        external_id: "plans",
        name: "Plans",
        products: [
          { id: "prod_1", external_id: "pro-monthly" },
          { id: "prod_2", external_id: null },
        ],
      }),
    ),
  ],
  discounts: [
    components.DiscountEntity$inboundSchema.parse(
      discountJson("disc_1", {
        mode: "test",
        object: "discount",
        expiry_date: undefined,
        external_id: "launch",
        applies_to_products: ["prod_1", "prod_2"],
      }),
    ),
  ],
});

/** A file as a person writes it: references by key, only the fields that matter. */
const handWritten = (): Json => ({
  $schema: CATALOG_SCHEMA_URL,
  version: 1,
  meters: [
    {
      external_id: "api-calls",
      name: "API calls",
      event_name: "api.call",
      aggregation: "count",
      unit_label: "calls",
    },
  ],
  products: [
    {
      external_id: "pro-monthly",
      name: "Pro",
      description: "Everything in Starter, plus API access.",
      price: 2900,
      currency: "USD",
      billing_type: "recurring",
      billing_period: "every-month",
      tax_mode: "exclusive",
      tax_category: "saas",
      metadata: { plan: "pro", seats: 5 },
      usage_prices: [
        { meter_external_id: "api-calls", unit_price: 0.002, settlement_mode: "postpaid" },
      ],
      features: [
        {
          external_id: "license",
          type: "licenseKey",
          description: "License key",
          license_key: { activation_limit: 3, expiry: null },
        },
      ],
    },
  ],
  product_groups: [
    {
      external_id: "plans",
      name: "Plans",
      upgrades_enabled: true,
      upgrade_behavior: "proration-charge-immediately",
      products: [{ external_id: "pro-monthly" }],
    },
  ],
  discounts: [
    {
      external_id: "launch",
      name: "Launch",
      code: "LAUNCH20",
      type: "percentage",
      percentage: 20,
      duration: "repeating",
      duration_in_months: 3,
      expiry_date: "2027-01-01T00:00:00.000Z",
      applies_to_product_external_ids: ["pro-monthly"],
    },
  ],
});
const withProduct = (fields: Json): Json => {
  const file = handWritten();
  file.products = [{ ...(file.products as Json[])[0], ...fields }];
  return file;
};

describe("the committed schema", () => {
  it("is what the generator writes from the contract", async () => {
    // Stale? Run: node packages/cli/scripts/sync-catalog-schema.mjs
    expect(committed).toBe(await renderCatalogSchema(spec));
  });

  it("is named by the address init writes, and reads the version the CLI reads", () => {
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.$id).toBe(CATALOG_SCHEMA_URL);
    expect(schema.properties.version.const).toBe(CATALOG_FILE_VERSION);
  });

  it("keeps the contract's descriptions and leaves only free maps open", () => {
    const product = schema.$defs.CreateProductRequestEntity;
    expect(product.properties.price.description).toBe(
      spec.components.schemas.CreateProductRequestEntity.properties.price.description,
    );
    expect(product.additionalProperties).toBe(false);
    expect(product.properties.metadata.additionalProperties).toBe(true);
    expect(committed).not.toContain("#/components/schemas/");
    expect(committed).not.toContain('"nullable"');
    expect(committed).not.toContain('"discriminator"');
  });
});

describe("a file against the schema", () => {
  it("accepts the file init writes, which starts with the $schema line", () => {
    const { file } = catalogFileFrom(store());
    expect(Object.keys(file).slice(0, 2)).toEqual(["$schema", "version"]);
    expect(file.$schema).toBe(CATALOG_SCHEMA_URL);
    expect(file.products[0].features).toHaveLength(3);
    const text = serializeCatalogFile(file);
    expect(text.startsWith(`{\n  "$schema": "${CATALOG_SCHEMA_URL}",\n  "version": 1,`)).toBe(true);
    expect(schemaErrors(JSON.parse(text))).toEqual([]);
    expect(parseCatalogFile(text).products).toHaveLength(1);
  });

  it("accepts init output for a product with custom_fields", () => {
    const { file } = catalogFileFrom({
      meters: [],
      products: [
        components.ProductEntity$inboundSchema.parse(
          productJson("prod_1", {
            external_id: "custom-fields",
            custom_fields: [
              {
                type: "text",
                key: "company",
                label: "Company",
                optional: false,
                text: { minimum_length: 2, max_length: 100, value: "Acme" },
                checkbox: null,
              },
              {
                type: "text",
                key: "notes",
                label: "Notes",
                text: { minimum_length: 0, max_length: null, value: null },
              },
              {
                type: "checkbox",
                key: "terms",
                label: "Terms",
                optional: true,
                text: null,
                checkbox: { label: "I agree", value: true },
              },
            ],
          }),
        ),
      ],
      productGroups: [],
      discounts: [],
    });
    const text = serializeCatalogFile(file);
    expect(schemaErrors(JSON.parse(text))).toEqual([]);
    expect(cliProblems(JSON.parse(text))).toEqual([]);
  });

  it("accepts a hand-written file, as the CLI does", () => {
    expect(schemaErrors(handWritten())).toEqual([]);
    expect(cliProblems(handWritten())).toEqual([]);
  });

  it("accepts the sample file of the docs page, as the CLI does", () => {
    const page = readFileSync("../docs/code/cli-catalog-file.mdx", "utf8");
    const sample = JSON.parse(page.match(/```json\n([\s\S]*?)```/)?.[1] ?? "null");
    expect(sample.$schema).toBe(CATALOG_SCHEMA_URL);
    expect(schemaErrors(sample)).toEqual([]);
    expect(cliProblems(sample)).toEqual([]);
  });

  it("refuses a misspelt field, at any depth, where the CLI refuses it", () => {
    expect(schemaErrors(withProduct({ pirce: 5 }))).toEqual(["/products/0 additionalProperties"]);
    expect(cliProblems(withProduct({ pirce: 5 }))).toEqual(["products[0].pirce"]);
    const nested = withProduct({
      usage_prices: [
        { meter_external_id: "api-calls", unit_price: 1, settlement_mode: "postpaid", unit: 2 },
      ],
    });
    expect(schemaErrors(nested)).toEqual(["/products/0/usage_prices/0 additionalProperties"]);
    expect(cliProblems(nested)).toEqual(["products[0].usage_prices[0].unit"]);
  });

  it("refuses an entry without a key, or with a blank one", () => {
    const file = handWritten();
    file.discounts = [{ name: "Launch", code: "LAUNCH20" }];
    expect(schemaErrors(file)).toEqual(["/discounts/0 required"]);
    expect(cliProblems(file)).toEqual(["discounts[0].external_id"]);
    expect(schemaErrors(withProduct({ external_id: " " }))).toEqual([
      "/products/0/external_id pattern",
    ]);
    expect(cliProblems(withProduct({ external_id: " " }))).toEqual(["products[0].external_id"]);
  });

  it("refuses another version, a missing version and an unknown section", () => {
    expect(schemaErrors({ ...handWritten(), version: 2 })).toEqual(["/version const"]);
    expect(schemaErrors({ products: [] })).toEqual([" required"]);
    expect(schemaErrors({ version: 1, prodcuts: [] })).toEqual([" additionalProperties"]);
    expect(cliProblems({ version: 1, prodcuts: [] })).toEqual(["prodcuts"]);
  });

  it("refuses a value of the wrong type and a value the contract does not list", () => {
    expect(schemaErrors(withProduct({ price: "ten" }))).toEqual(["/products/0/price type"]);
    expect(cliProblems(withProduct({ price: "ten" }))).toEqual(["products[0].price"]);
    expect(schemaErrors(withProduct({ billing_period: "weekly" }))).toEqual([
      "/products/0/billing_period enum",
    ]);
    expect(cliProblems(withProduct({ billing_period: "weekly" }))).toEqual([
      "products[0].billing_period",
    ]);
  });
});

describe("parseCatalogFile", () => {
  it("accepts a $schema line and ignores it", () => {
    const withLine = parseCatalogFile(JSON.stringify(handWritten()));
    const { $schema: _line, ...rest } = handWritten();
    expect(withLine).toEqual(parseCatalogFile(JSON.stringify(rest)));
    expect(cliProblems({ $schema: "./my-own.schema.json", version: 1 })).toEqual([]);
  });

  it("refuses a $schema that is not a string", () => {
    expect(cliProblems({ $schema: 1, version: 1 })).toEqual(["$schema"]);
    expect(cliProblems({ $schema: null, version: 1 })).toEqual(["$schema"]);
    expect(schemaErrors({ $schema: 1, version: 1 })).toEqual(["/$schema type"]);
  });
});

describe("buildCatalogSchema", () => {
  /** A contract with the constructs the converter handles, some of which today's contract lacks. */
  const contract = (body: Json, schemas: Json = {}) => {
    const post = (name: string) => ({
      post: {
        requestBody: {
          content: { "application/json": { schema: { $ref: `#/components/schemas/${name}` } } },
        },
      },
    });
    const key = { external_id: { type: "string" } };
    return {
      openapi: "3.0.0",
      paths: {
        "/v1/meters": post("Body"),
        "/v1/products": post("Other"),
        "/v1/product-groups": post("Other"),
        "/v1/discounts": post("Other"),
      },
      components: {
        schemas: {
          Body: { type: "object", ...body, properties: { ...key, ...(body.properties as Json) } },
          Other: { type: "object", properties: key },
          ...schemas,
        },
      },
    };
  };
  const built = (body: Json, schemas: Json = {}) => buildCatalogSchema(contract(body, schemas));

  it("converts what only OpenAPI has", () => {
    const { $defs } = built(
      {
        properties: {
          note: { type: "string", nullable: true, example: "hi" },
          mode: { type: "string", enum: ["a", "b"], nullable: true },
          never: { type: "object", nullable: true, enum: [null], additionalProperties: false },
          part: { nullable: true, allOf: [{ $ref: "#/components/schemas/Part" }] },
          kind: {
            oneOf: [{ $ref: "#/components/schemas/Part" }],
            discriminator: { propertyName: "type" },
          },
        },
      },
      { Part: { type: "object", properties: { type: { type: "string" } }, "x-internal": true } },
    );
    expect($defs.Body.properties.note).toEqual({ type: ["string", "null"], examples: ["hi"] });
    expect($defs.Body.properties.mode).toEqual({
      type: ["string", "null"],
      enum: ["a", "b", null],
    });
    expect($defs.Body.properties.never).toEqual({ type: "null" });
    expect($defs.Body.properties.part).toEqual({
      anyOf: [{ allOf: [{ $ref: "#/$defs/Part" }] }, { type: "null" }],
    });
    expect($defs.Body.properties.kind).toEqual({ oneOf: [{ $ref: "#/$defs/Part" }] });
    expect($defs.Part).toEqual({
      type: "object",
      properties: { type: { type: "string" } },
      additionalProperties: false,
    });
    expect(() => new Ajv2020({ strict: true }).compile(built({}))).not.toThrow();
  });

  it("leaves the parts of an allOf that adds fields open", () => {
    const { $defs } = built(
      {
        properties: {
          both: {
            allOf: [
              { $ref: "#/components/schemas/A" },
              { type: "object", properties: { b: { type: "string" } } },
            ],
          },
        },
      },
      { A: { type: "object", properties: { a: { type: "string" } } } },
    );
    expect($defs.A).not.toHaveProperty("additionalProperties");
    expect($defs.Body.properties.both.allOf[1]).not.toHaveProperty("additionalProperties");
    expect($defs.Body.additionalProperties).toBe(false);
  });

  it("requires a key on every entry and refuses a contract it can't read", () => {
    const { properties } = built({});
    for (const section of ["meters", "products", "product_groups", "discounts"])
      expect(properties[section].items.required).toEqual(["external_id"]);
    expect(properties.meters.items.$ref).toBe("#/$defs/Body");
    expect(() => buildCatalogSchema({ ...contract({}), openapi: "3.1.0" })).toThrow("OpenAPI 3.0");
  });
});
