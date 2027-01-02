import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as components from "creem/models/components";
import { catalogFileFrom, serializeCatalogFile } from "../src/lib/catalog/file";
import { parseCatalogFile } from "../src/lib/catalog/file-plan";
import { readCatalogText } from "../src/lib/catalog/load";
import type { CreemCatalog } from "../src/lib/migration/catalog";
import { harness } from "./helpers";
import { productJson } from "./migrate-fixtures";
import { discountJson, featureJson, meterJson, productGroupJson } from "./promote-fixtures";

/**
 * ENG-4529: `creem catalog init` writes the store's keyed catalog as upsert
 * bodies. It never gives an item a key, and it says what it left out.
 */

type Json = Record<string, unknown>;
const product = (id: string, fields: Json = {}) =>
  components.ProductEntity$inboundSchema.parse(productJson(id, fields));
const meter = (id: string, fields: Json = {}) =>
  components.MeterApiResponseDto$inboundSchema.parse(meterJson(id, fields));
const group = (id: string, fields: Json = {}) =>
  components.ProductGroupEntity$inboundSchema.parse(productGroupJson(id, fields));
const discount = (id: string, fields: Json = {}) =>
  components.DiscountEntity$inboundSchema.parse(
    discountJson(id, { mode: "test", object: "discount", expiry_date: undefined, ...fields }),
  );

const store = (): CreemCatalog => ({
  meters: [
    meter("mtr_1", { external_id: "api-calls", name: "API calls", event_name: "api.call" }),
    meter("mtr_2", { name: "Unkeyed" }),
    meter("mtr_3", { external_id: "old", status: "archived" }),
  ],
  products: [
    product("prod_1", {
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
        { id: "feat_3", type: "githubRepository", description: "Repo", external_id: null },
      ],
    }),
    product("prod_2", { name: "No key" }),
  ],
  productGroups: [
    group("pg_1", {
      external_id: "plans",
      name: "Plans",
      products: [
        { id: "prod_1", external_id: "pro-monthly" },
        { id: "prod_2", external_id: null },
      ],
    }),
  ],
  discounts: [
    discount("disc_1", { external_id: "launch", applies_to_products: ["prod_1", "prod_2"] }),
    discount("disc_2"),
  ],
});

describe("catalogFileFrom", () => {
  it("writes one upsert body per keyed item, each accepted by the SDK's request schema", () => {
    const { file } = catalogFileFrom(store());
    expect(Object.keys(file)).toEqual([
      "$schema",
      "version",
      "meters",
      "products",
      "product_groups",
      "discounts",
    ]);
    expect(file.version).toBe(1);
    expect(file.meters.map((m) => m.external_id)).toEqual(["api-calls"]);
    expect(file.products.map((p) => p.external_id)).toEqual(["pro-monthly"]);
    expect(file.product_groups.map((g) => g.external_id)).toEqual(["plans"]);
    expect(file.discounts.map((d) => d.external_id)).toEqual(["launch"]);
    for (const entry of file.meters) components.CreateMeterApiRequestDto$inboundSchema.parse(entry);
    for (const entry of file.products)
      components.CreateProductRequestEntity$inboundSchema.parse(entry);
    for (const entry of file.product_groups)
      components.CreateProductGroupRequestEntity$inboundSchema.parse(entry);
    for (const entry of file.discounts)
      components.CreateDiscountRequestEntity$inboundSchema.parse(entry);
  });

  it("names references by key, and by id only where the target has no key", () => {
    const { file, notes } = catalogFileFrom(store());
    const pro = file.products[0];
    expect(pro.usage_prices).toEqual([
      expect.objectContaining({ meter_external_id: "api-calls", unit_price: 0.002 }),
    ]);
    expect(pro.usage_prices).not.toEqual([expect.objectContaining({ meter_id: "mtr_1" })]);
    expect(file.product_groups[0].products).toEqual([
      { external_id: "pro-monthly" },
      { id: "prod_2" },
    ]);
    expect(file.discounts[0]).toMatchObject({
      applies_to_product_external_ids: ["pro-monthly"],
      applies_to_products: ["prod_2"],
    });
    expect(notes.filter((n) => n.code === "reference_by_id").map((n) => n.key)).toEqual([
      "pro-monthly",
      "plans",
      "launch",
    ]);
  });

  it("writes the recurring interval only for a custom billing period", () => {
    const monthly = { recurring_interval: "month", recurring_interval_count: 1 };
    const { file } = catalogFileFrom({
      ...store(),
      products: [
        product("prod_1", { external_id: "monthly", billing_period: "every-month", ...monthly }),
        product("prod_2", {
          external_id: "fortnightly",
          billing_period: "custom",
          recurring_interval: "week",
          recurring_interval_count: 2,
        }),
      ],
      productGroups: [],
      discounts: [],
    });
    expect(file.products[0]).not.toHaveProperty("recurring_interval");
    expect(file.products[0]).not.toHaveProperty("recurring_interval_count");
    expect(file.products[1]).toMatchObject({
      recurring_interval: "week",
      recurring_interval_count: 2,
    });
  });

  it("carries no ids, timestamps or stored-only fields of the item itself", () => {
    const { file } = catalogFileFrom(store());
    for (const entry of [...file.meters, ...file.products, ...file.discounts])
      for (const field of ["id", "mode", "object", "created_at", "updated_at", "store_id"])
        expect(entry).not.toHaveProperty(field);
  });

  it("lists every item without a key and never invents one", () => {
    const { file, notes } = catalogFileFrom(store());
    expect(notes.filter((n) => n.code === "no_key").map((n) => n.id)).toEqual([
      "mtr_2",
      "prod_2",
      "disc_2",
    ]);
    expect(JSON.stringify(file)).not.toContain("No key");
    expect(notes.find((n) => n.id === "prod_2")?.message).toContain(
      "creem products update prod_2 --external-id <key>",
    );
  });

  it("leaves an archived meter and a feature it can't write back out, and says so", () => {
    const { file, notes } = catalogFileFrom(store());
    expect(notes.find((n) => n.code === "archived_meter")?.id).toBe("mtr_3");
    const features = file.products[0].features as Json[];
    expect(features.map((f) => f.type)).toEqual(["licenseKey", "custom"]);
    expect(features[0]).toMatchObject({ external_id: "license" });
    expect(features[0]).not.toHaveProperty("id");
    expect(features[1]).toMatchObject({ id: "feat_2" });
    expect(notes.find((n) => n.code === "feature_left_out")?.message).toContain("githubRepository");
  });

  it("converts product custom_fields from response shape to request shape", () => {
    const { file, notes } = catalogFileFrom({
      meters: [],
      products: [
        product("prod_1", {
          external_id: "with-custom-fields",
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
              optional: null,
              text: { minimum_length: 0, max_length: null, value: null },
            },
            {
              type: "text",
              key: "handle",
              label: "Handle",
              text: { minimum_length: null, max_length: null, value: "draft" },
            },
            {
              type: "checkbox",
              key: "terms",
              label: "Terms",
              optional: true,
              text: null,
              checkbox: { label: "I agree", value: true },
            },
            {
              type: "checkbox",
              key: "newsletter",
              label: "Newsletter",
              checkbox: { label: null, value: false },
            },
          ],
        }),
        product("prod_2", { external_id: "empty-custom-fields", custom_fields: [] }),
        product("prod_3", { external_id: "null-custom-fields", custom_fields: null }),
      ],
      productGroups: [],
      discounts: [],
    });

    expect(notes).toEqual([]);
    expect(file.products[0].custom_fields).toEqual([
      {
        type: "text",
        key: "company",
        label: "Company",
        optional: false,
        text: { max_length: 100, min_length: 2 },
      },
      {
        type: "text",
        key: "notes",
        label: "Notes",
        text: { min_length: 0 },
      },
      {
        type: "text",
        key: "handle",
        label: "Handle",
      },
      {
        type: "checkbox",
        key: "terms",
        label: "Terms",
        optional: true,
        checkbox: { label: "I agree" },
      },
      {
        type: "checkbox",
        key: "newsletter",
        label: "Newsletter",
      },
    ]);
    expect(file.products[1]).not.toHaveProperty("custom_fields");
    expect(file.products[2]).not.toHaveProperty("custom_fields");

    const parsed = parseCatalogFile(serializeCatalogFile(file));
    expect(parsed.products?.[0].customFields).toEqual([
      {
        type: "text",
        key: "company",
        label: "Company",
        optional: false,
        text: { maxLength: 100, minLength: 2 },
      },
      {
        type: "text",
        key: "notes",
        label: "Notes",
        text: { minLength: 0 },
      },
      {
        type: "text",
        key: "handle",
        label: "Handle",
      },
      {
        type: "checkbox",
        key: "terms",
        label: "Terms",
        optional: true,
        checkbox: { label: "I agree" },
      },
      {
        type: "checkbox",
        key: "newsletter",
        label: "Newsletter",
      },
    ]);
  });
});

describe("creem catalog init", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "creem-catalog-init-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function cli(catalog = store()) {
    const h = harness();
    const page = { nextPage: null, totalRecords: 0, totalPages: 1, currentPage: 1, prevPage: null };
    vi.spyOn(h.client.products, "search").mockResolvedValue({
      result: { items: catalog.products, pagination: page },
    } as never);
    vi.spyOn(h.client.discounts, "search").mockResolvedValue({
      result: { items: catalog.discounts, pagination: page },
    } as never);
    vi.spyOn(h.client.productGroups, "list").mockResolvedValue({
      result: { data: catalog.productGroups, hasMore: false },
    } as never);
    vi.spyOn(h.client.meters, "listMeters").mockResolvedValue({
      result: { data: catalog.meters ?? [], hasMore: false },
    } as never);
    const writes = [
      vi.spyOn(h.client.products, "create"),
      vi.spyOn(h.client.products, "update"),
      vi.spyOn(h.client.meters, "createMeter"),
      vi.spyOn(h.client.discounts, "create"),
    ];
    return { ...h, writes };
  }

  it("writes the file, reports what it left out, and writes nothing to Creem", async () => {
    const { run, writes } = cli();
    const path = join(dir, "creem.catalog.json");
    const result = await run(["catalog", "init", "--file", path]);
    expect(result.code).toBe(0);
    const file = JSON.parse(readFileSync(path, "utf8"));
    expect(file.products).toHaveLength(1);
    expect(result.stdout).toContain("1 meter, 1 product, 1 product group, 1 discount");
    expect(result.stdout).toContain("Not in the file (4)");
    expect(result.stdout).toContain('product prod_2 "No key"');
    for (const write of writes) expect(write).not.toHaveBeenCalled();
  });

  it("does not overwrite a file without --force", async () => {
    const { run } = cli();
    const path = join(dir, "creem.catalog.json");
    writeFileSync(path, "mine");
    const refused = await run(["catalog", "init", "--file", path]);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain("already exists");
    expect(readFileSync(path, "utf8")).toBe("mine");
    const forced = await run(["catalog", "init", "--file", path, "--force"]);
    expect(forced.code).toBe(0);
    expect(JSON.parse(readFileSync(path, "utf8")).version).toBe(1);
  });

  it("prints the report as JSON with --json", async () => {
    const { run } = cli();
    const result = await run(["catalog", "init", "--file", join(dir, "c.json"), "--json"]);
    const report = JSON.parse(result.stdout);
    expect(report.written).toEqual({ meters: 1, products: 1, product_groups: 1, discounts: 1 });
    expect(report.notes.length).toBeGreaterThan(0);
  });

  it("writes product custom_fields that parseCatalogFile accepts in JSON and YAML", async () => {
    const catalog: CreemCatalog = {
      meters: [],
      products: [
        product("prod_1", {
          external_id: "pro-custom",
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
              type: "checkbox",
              key: "terms",
              label: "Terms",
              optional: true,
              text: null,
              checkbox: { label: "I agree", value: true },
            },
          ],
        }),
      ],
      productGroups: [],
      discounts: [],
    };
    const { run } = cli(catalog);
    const jsonPath = join(dir, "creem.catalog.json");
    const jsonInit = await run(["catalog", "init", "--file", jsonPath]);
    expect(jsonInit.code, jsonInit.stderr).toBe(0);
    const parsedJson = parseCatalogFile(readFileSync(jsonPath, "utf8"));
    expect(parsedJson.products?.[0].customFields).toEqual([
      {
        type: "text",
        key: "company",
        label: "Company",
        optional: false,
        text: { maxLength: 100, minLength: 2 },
      },
      {
        type: "checkbox",
        key: "terms",
        label: "Terms",
        optional: true,
        checkbox: { label: "I agree" },
      },
    ]);

    const yamlPath = join(dir, "creem.catalog.yaml");
    const yamlInit = await run(["catalog", "init", "--file", yamlPath]);
    expect(yamlInit.code, yamlInit.stderr).toBe(0);
    const parsedYaml = parseCatalogFile(await readCatalogText(yamlPath));
    expect(parsedYaml.products?.[0].customFields).toEqual(parsedJson.products?.[0].customFields);
  });
});
