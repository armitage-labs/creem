import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as components from "creem/models/components";
import { catalogFileFrom, serializeCatalogFile } from "../src/lib/catalog/file";
import { CatalogFileError, parseCatalogFile, planCatalogFile } from "../src/lib/catalog/file-plan";
import type { CreemCatalog } from "../src/lib/migration/catalog";
import { harness } from "./helpers";
import { fakeCreem, productJson } from "./migrate-fixtures";
import { discountJson, meterJson, productGroupJson } from "./promote-fixtures";

/**
 * ENG-4650: `creem catalog validate` reads a catalog file as keyed upserts,
 * checks them with Creem and writes nothing.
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
  meters: [meter("mtr_1", { external_id: "api-calls", name: "API calls" })],
  products: [
    product("prod_1", { external_id: "pro", name: "Pro" }),
    product("prod_2", { external_id: "team", name: "Team" }),
    product("prod_3", { name: "No key" }),
  ],
  productGroups: [
    group("pg_1", {
      external_id: "plans",
      name: "Plans",
      products: [
        { id: "prod_1", external_id: "pro" },
        { id: "prod_2", external_id: "team" },
      ],
    }),
  ],
  discounts: [discount("disc_1", { external_id: "launch", applies_to_products: ["prod_1"] })],
});

const problemsOf = (text: string) => {
  try {
    parseCatalogFile(text);
  } catch (error) {
    if (error instanceof CatalogFileError) return error.problems;
    throw error;
  }
  return [];
};
const file = (sections: Json) => JSON.stringify({ version: 1, ...sections });
const pro = {
  external_id: "pro",
  name: "Pro",
  price: 1000,
  currency: "USD",
  billing_type: "onetime",
};

describe("parseCatalogFile", () => {
  it("reads the file that init writes", () => {
    const text = serializeCatalogFile(catalogFileFrom(store()).file);
    const parsed = parseCatalogFile(text);
    expect(parsed.meters?.map((m) => m.externalId)).toEqual(["api-calls"]);
    expect(parsed.products?.map((p) => p.externalId)).toEqual(["pro", "team"]);
    expect(parsed.productGroups?.map((g) => g.externalId)).toEqual(["plans"]);
    expect(parsed.discounts?.map((d) => d.externalId)).toEqual(["launch"]);
  });

  it("keeps a kind the file leaves out undefined", () => {
    const parsed = parseCatalogFile(file({ products: [pro] }));
    expect(parsed.products).toHaveLength(1);
    expect(parsed.meters).toBeUndefined();
    expect(parsed.discounts).toBeUndefined();
  });

  it("refuses bad JSON, another version and an unknown section", () => {
    expect(problemsOf("{")[0].message).toContain("Not valid JSON");
    expect(problemsOf(JSON.stringify({ version: 2 }))[0].path).toBe("version");
    expect(problemsOf(file({ prodcuts: [] }))[0]).toMatchObject({ path: "prodcuts" });
  });

  it("refuses an entry without a key and a key used twice", () => {
    expect(problemsOf(file({ products: [{ name: "Pro" }] }))[0].path).toBe(
      "products[0].external_id",
    );
    const twice = problemsOf(file({ products: [pro, pro] }));
    expect(twice).toHaveLength(1);
    expect(twice[0].message).toContain("already used by products[0]");
  });

  it("refuses what the request schema refuses, naming the field", () => {
    const problems = problemsOf(file({ products: [{ ...pro, price: "ten" }] }));
    expect(problems[0].path).toBe("products[0].price");
  });

  it("refuses a field the request doesn't have instead of dropping it", () => {
    const problems = problemsOf(
      file({
        products: [
          {
            ...pro,
            pirce: 5,
            usage_prices: [
              { meter_id: "mtr_1", unit_price: 1, settlement_mode: "postpaid", unit: 2 },
            ],
          },
        ],
      }),
    );
    expect(problems.map((p) => p.path)).toEqual([
      "products[0].pirce",
      "products[0].usage_prices[0].unit",
    ]);
  });
});

describe("planCatalogFile", () => {
  it("plans one keyed upsert per entry in dependency order, create or update by key", () => {
    const parsed = parseCatalogFile(
      file({
        discounts: [{ external_id: "launch", name: "Launch" }],
        products: [pro, { ...pro, external_id: "new", name: "New" }],
        meters: [{ external_id: "api-calls", name: "API calls" }],
      }),
    );
    const { plan } = planCatalogFile(parsed, store());
    expect(plan.requests.map((r) => `${r.type} ${r.key}`)).toEqual([
      "upsert_meter api-calls",
      "upsert_product pro",
      "upsert_product new",
      "upsert_discount launch",
    ]);
    expect(plan.report.items.map((i) => [i.key, i.action, i.creem_id])).toEqual([
      ["api-calls", "update", "mtr_1"],
      ["pro", "update", "prod_1"],
      ["new", "create", null],
      ["launch", "update", "disc_1"],
    ]);
  });

  it("lists the store's items the file doesn't name, only for the kinds it has", () => {
    const parsed = parseCatalogFile(file({ products: [pro] }));
    const { notInFile } = planCatalogFile(parsed, store());
    expect(notInFile).toEqual([
      { kind: "product", id: "prod_2", key: "team", name: "Team" },
      { kind: "product", id: "prod_3", key: null, name: "No key" },
    ]);
  });

  it("names a stored product the file doesn't list by its id", () => {
    const parsed = parseCatalogFile(
      file({
        products: [pro],
        product_groups: [
          { external_id: "plans", products: [{ external_id: "pro" }, { external_id: "team" }] },
        ],
        discounts: [{ external_id: "launch", applies_to_product_external_ids: ["pro", "team"] }],
      }),
    );
    const { plan } = planCatalogFile(parsed, store());
    const groupWrite = plan.requests.find((r) => r.type === "upsert_product_group");
    expect(
      groupWrite?.type === "upsert_product_group" &&
        groupWrite.request.createProductGroupRequestEntity.products,
    ).toEqual([{ externalId: "pro" }, { id: "prod_2" }]);
    const discountWrite = plan.requests.find((r) => r.type === "upsert_discount");
    expect(
      discountWrite?.type === "upsert_discount" &&
        discountWrite.request.createDiscountRequestEntity,
    ).toMatchObject({ appliesToProductExternalIds: ["pro"], appliesToProducts: ["prod_2"] });
  });

  it("fails an entry that names a product key nobody has", () => {
    const parsed = parseCatalogFile(
      file({ discounts: [{ external_id: "launch", applies_to_product_external_ids: ["gone"] }] }),
    );
    const { plan } = planCatalogFile(parsed, store());
    expect(plan.report.items[0]).toMatchObject({
      status: "failed",
      error: { code: "reference_not_found", status: null },
    });
  });

  it("leaves products omitted on a product group without products and keeps an explicit empty array", () => {
    const parsed = parseCatalogFile(
      file({
        product_groups: [
          { external_id: "plans", name: "All plans" },
          { external_id: "cleared", name: "Cleared", products: [] },
        ],
      }),
    );
    const { plan } = planCatalogFile(parsed, store());
    const omittedReq = plan.requests.find(
      (r) => r.type === "upsert_product_group" && r.key === "plans",
    );
    const omittedBody =
      omittedReq?.type === "upsert_product_group"
        ? omittedReq.request.createProductGroupRequestEntity
        : undefined;
    expect(omittedBody).toBeDefined();
    expect("products" in omittedBody!).toBe(false);
    expect(omittedBody!.products).toBeUndefined();
    expect(plan.report.items.find((i) => i.key === "plans")?.members).toBeUndefined();

    const emptyReq = plan.requests.find(
      (r) => r.type === "upsert_product_group" && r.key === "cleared",
    );
    const emptyBody =
      emptyReq?.type === "upsert_product_group"
        ? emptyReq.request.createProductGroupRequestEntity
        : undefined;
    expect(emptyBody?.products).toEqual([]);
    expect(plan.report.items.find((i) => i.key === "cleared")?.members).toEqual([]);
  });
});

describe("creem catalog validate", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "creem-catalog-validate-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** The CLI on the fixture store; `answers` is Creem's check result per key. */
  function cli(answers: Record<string, Json> = {}) {
    const h = harness();
    const catalog = store();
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
    const meters = vi.spyOn(h.client.meters, "listMeters").mockResolvedValue({
      result: { data: catalog.meters ?? [], hasMore: false },
    } as never);
    const answerFor = (key: string): Json => answers[key] ?? { result: "unchanged", changes: [] };
    const validate = vi.spyOn(h.client.catalog, "validate").mockImplementation((async (request: {
      items: { body: Json }[];
    }) => ({
      items: request.items.map((item) => {
        const answer = answerFor(String(item.body.external_id));
        if (answer.refuse) return { valid: false, status: 400, error: answer.refuse };
        return {
          valid: true,
          status: 200,
          response: {
            id: `id_${String(item.body.external_id)}`,
            write_result: { dry_run: true, warnings: [], ...answer },
          },
        };
      }),
    })) as never);
    const dryRun = (request: { dryRun?: boolean } & Json) => {
      const body = (request.createProductGroupRequestEntity ??
        request.createDiscountRequestEntity) as { externalId: string };
      return {
        id: `id_${body.externalId}`,
        writeResult: { dryRun: request.dryRun, warnings: [], ...answerFor(body.externalId) },
      };
    };
    const groups = vi
      .spyOn(h.client.productGroups, "create")
      .mockImplementation((async (request: never) => dryRun(request)) as never);
    const discounts = vi
      .spyOn(h.client.discounts, "create")
      .mockImplementation((async (request: never) => dryRun(request)) as never);
    const writes = [
      vi.spyOn(h.client.products, "create"),
      vi.spyOn(h.client.products, "update"),
      vi.spyOn(h.client.meters, "createMeter"),
      vi.spyOn(h.client.discounts, "update"),
      vi.spyOn(h.client.productGroups, "update"),
    ];
    /** No call reached Creem except reads, validate and dry runs. */
    const expectNothingWritten = () => {
      for (const write of writes) expect(write).not.toHaveBeenCalled();
      for (const call of [...groups.mock.calls, ...discounts.mock.calls])
        expect(call[0]).toMatchObject({ dryRun: true });
    };
    const write = (sections: Json) => {
      const path = join(dir, "creem.catalog.json");
      writeFileSync(path, file(sections));
      return path;
    };
    return { ...h, validate, meters, expectNothingWritten, write };
  }

  it("reports a file that matches the store as unchanged and exits 0", async () => {
    const { run, expectNothingWritten } = cli();
    const path = join(dir, "creem.catalog.json");
    writeFileSync(path, serializeCatalogFile(catalogFileFrom(store()).file));
    const result = await run(["catalog", "validate", "--file", path]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Create 0 · Update 0 · Unchanged 5");
    expect(result.stdout).toContain("Nothing was written.");
    expectNothingWritten();
  });

  it("reports a changed entry with its fields and a new key as created", async () => {
    const { run, write, expectNothingWritten } = cli({
      pro: { result: "updated", changes: [{ path: "price" }] },
      new: { result: "created", changes: [] },
    });
    const path = write({ products: [pro, { ...pro, external_id: "new", name: "New" }] });
    const result = await run(["catalog", "validate", "--file", path, "--json"]);
    expect(result.code).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.mode).toBe("validate");
    expect(report.summary).toMatchObject({ create: 1, update: 1, unchanged: 0, failed: 0 });
    expect(report.items).toEqual([
      expect.objectContaining({ key: "pro", action: "update", changes: ["price"] }),
      expect.objectContaining({ key: "new", action: "create", creem_id: null }),
    ]);
    expect(report.not_in_file.map((item: Json) => item.id)).toEqual(["prod_2", "prod_3"]);
    expectNothingWritten();
  });

  it("reports the entry Creem refuses and exits 8", async () => {
    const { run, write, expectNothingWritten } = cli({
      pro: { refuse: { code: "validation_failed", message: "price must not be less than 100" } },
    });
    const result = await run(["catalog", "validate", "--file", write({ products: [pro] })]);
    expect(result.code).toBe(8);
    expect(result.stdout).toContain("REFUSED by Creem");
    expect(result.stdout).toContain("price must not be less than 100");
    expect(result.stderr).toContain("an apply would write nothing");
    expectNothingWritten();
  });

  it("refuses an entry whose reference Creem's dry run only warns about", async () => {
    // A real write of this entry answers 400, so an apply must not start.
    const { run, write, expectNothingWritten } = cli({
      pro: {
        result: "created",
        warnings: [
          { code: "reference_not_found", path: "usage_prices[0].meter_external_id", key: "gone" },
        ],
      },
    });
    const result = await run([
      "catalog",
      "validate",
      "--file",
      write({ products: [pro] }),
      "--json",
    ]);
    expect(result.code).toBe(8);
    expect(JSON.parse(result.stdout).items[0]).toMatchObject({
      status: "failed",
      error: {
        code: "reference_not_found",
        message: expect.stringContaining("usage_prices[0].meter_external_id gone"),
      },
    });
    expectNothingWritten();
  });

  it("refuses a file that isn't valid before any request, with exit 2", async () => {
    const { run, write, validate, client } = cli();
    const path = write({ products: [{ ...pro, pirce: 5 }, { name: "No key" }] });
    const result = await run(["catalog", "validate", "--file", path]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("products[0].pirce");
    expect(result.stderr).toContain("products[1].external_id");
    expect(validate).not.toHaveBeenCalled();
    expect(client.products.search).not.toHaveBeenCalled();
  });

  it("says where the file should be when there is none", async () => {
    const { run } = cli();
    const result = await run(["catalog", "validate", "--file", join(dir, "missing.json")]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("creem catalog init");
  });

  it("doesn't read meters for a file without a meters section", async () => {
    const { run, write, meters } = cli();
    await run(["catalog", "validate", "--file", write({ products: [pro] })]);
    expect(meters).not.toHaveBeenCalled();
  });

  it("does not report a products change when a product group omits products", async () => {
    const creem = fakeCreem();
    await creem.client.products.create({
      createProductRequestEntity: parseCatalogFile(
        file({ products: [{ ...pro, description: "Pro plan" }] }),
      ).products![0],
    });
    await creem.client.productGroups.create({
      createProductGroupRequestEntity: {
        externalId: "plans",
        name: "Plans",
        products: [{ externalId: "pro" }],
      },
    });
    const h = harness(creem.client);
    const path = join(dir, "creem.catalog.json");

    writeFileSync(path, file({ product_groups: [{ external_id: "plans", name: "Plans" }] }));
    const unchanged = await h.run(["catalog", "validate", "--file", path, "--json"]);
    expect(unchanged.code).toBe(0);
    expect(JSON.parse(unchanged.stdout).items).toEqual([
      expect.objectContaining({ key: "plans", action: "unchanged", changes: [] }),
    ]);

    writeFileSync(path, file({ product_groups: [{ external_id: "plans", name: "All plans" }] }));
    const renamed = await h.run(["catalog", "validate", "--file", path, "--json"]);
    expect(renamed.code).toBe(0);
    expect(JSON.parse(renamed.stdout).items).toEqual([
      expect.objectContaining({ key: "plans", action: "update", changes: ["name"] }),
    ]);

    writeFileSync(
      path,
      file({ product_groups: [{ external_id: "plans", name: "Plans", products: [] }] }),
    );
    const emptied = await h.run(["catalog", "validate", "--file", path, "--json"]);
    expect(emptied.code).toBe(0);
    expect(JSON.parse(emptied.stdout).items).toEqual([
      expect.objectContaining({ key: "plans", action: "update", changes: ["products"] }),
    ]);
  });
});
