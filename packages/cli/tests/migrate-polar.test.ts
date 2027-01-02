import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { harness } from "./helpers";
import { fakeCreem, productJson } from "./migrate-fixtures";
import {
  ID,
  LOCAL_FILES,
  POLAR_ORG_ID,
  POLAR_TOKEN,
  polarDocs,
  polarFetch,
} from "./migrate-polar-fixtures";
import { readCreemCatalog } from "../src/lib/migration/catalog";
import { checkMigration, executeMigration } from "../src/lib/migration/writer";
import { PolarClient, fetchPolarCatalog } from "../src/lib/migration/polar/source";
import { fromPolar } from "../src/lib/migration/polar/map";
import type { MigrationPlan, MigrationRequest } from "../src/lib/migration/plan";

const NOW = new Date("2026-11-27T12:00:00.000Z");
const GOLDEN = join(__dirname, "fixtures", "polar", "golden");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const emptyCatalog = { products: [], productGroups: [], discounts: [], meters: [] };
afterEach(() => vi.unstubAllGlobals());

async function polarObjects(
  docs = polarDocs(),
  options: { pageSize?: number; filesDir?: string } = {},
) {
  const polar = polarFetch(docs, options);
  const client = new PolarClient(POLAR_TOKEN, { server: "sandbox", fetch: polar.fetcher });
  return { ...(await fetchPolarCatalog(client, { filesDir: options.filesDir })), polar };
}
async function plan(
  catalog = emptyCatalog,
  options: Parameters<typeof fromPolar>[2] & { filesDir?: string } = {},
) {
  const { objects } = await polarObjects(polarDocs(), { filesDir: options.filesDir });
  return fromPolar(objects, catalog, { now: NOW, ...options });
}
const item = (p: Pick<MigrationPlan, "report">, key: string, kind?: string) =>
  p.report.items.find((i) => i.key === key && (!kind || i.kind === kind))!;
const request = (p: MigrationPlan, key: string, type?: MigrationRequest["type"]) =>
  p.requests.find((r) => r.key === key && (!type || r.type === type))!;
const productBody = (p: MigrationPlan, key: string) => {
  const r = request(p, key, "upsert_product");
  return r.type === "upsert_product" ? r.request.createProductRequestEntity : undefined;
};

async function migrate(
  creem: ReturnType<typeof fakeCreem>,
  options: {
    adoption?: Record<string, string>;
    force?: boolean;
    includeArchived?: boolean;
    filesDir?: string;
    docs?: ReturnType<typeof polarDocs>;
  } = {},
) {
  const { objects, polar } = await polarObjects(options.docs ?? polarDocs(), {
    filesDir: options.filesDir,
  });
  const catalog = await readCreemCatalog(creem.client, { meters: true });
  const planned = fromPolar(objects, catalog, {
    now: NOW,
    adoption: options.adoption,
    includeArchived: options.includeArchived,
  });
  const checked = planned.answerErrors.length
    ? planned
    : await checkMigration(creem.client, planned);
  if (checked.report.items.some((i) => i.status === "failed") && !options.force)
    return { plan: planned, checked, report: undefined };
  const report = await executeMigration(creem.client, checked, {
    files: objects.fileDigests,
    fetch: polar.fetcher,
    delayMs: 0,
    force: options.force,
  });
  return { plan: planned, checked, report, slotPosts: polar.slotPosts };
}

describe("Polar source", () => {
  it("reads the organization's products and meters with GETs only, and never customers or orders", async () => {
    const { objects, failures, polar } = await polarObjects();
    expect(failures).toEqual([]);
    expect(objects.organization.id).toBe(POLAR_ORG_ID);
    expect(objects.products).toHaveLength(19);
    expect(objects.meters.map((m) => m.id)).toContain(ID.meterApiCalls);
    expect(objects.discounts).toHaveLength(5);
    for (const r of polar.requests) {
      expect(new URL(r.url).hostname).toBe("sandbox-api.polar.sh");
      expect(r.authorization).toBe(`Bearer ${POLAR_TOKEN}`);
    }
    expect(polar.requests.map((r) => new URL(r.url).pathname)).toEqual(
      expect.arrayContaining([
        "/v1/organizations/",
        "/v1/products/",
        "/v1/meters/",
        "/v1/discounts/",
      ]),
    );
  });

  it("reads every page of a list", async () => {
    const { objects, polar } = await polarObjects(polarDocs(), { pageSize: 4 });
    expect(objects.products).toHaveLength(19);
    expect(polar.requests.filter((r) => r.url.includes("/v1/products/"))).toHaveLength(5);
  });

  it("uses api.polar.sh for the production server", async () => {
    const polar = polarFetch();
    await fetchPolarCatalog(new PolarClient(POLAR_TOKEN, { fetch: polar.fetcher }));
    expect(new Set(polar.requests.map((r) => new URL(r.url).hostname))).toEqual(
      new Set(["api.polar.sh"]),
    );
  });

  it("reports a list it couldn't read as a fetch failure, without the token", async () => {
    const polar = polarFetch();
    polar.fail("/v1/meters");
    const client = new PolarClient(POLAR_TOKEN, {
      server: "sandbox",
      fetch: polar.fetcher,
      delayMs: 0,
    });
    const { failures } = await fetchPolarCatalog(client);
    expect(failures).toEqual([{ kind: "meters", message: expect.stringContaining("500") }]);
    expect(JSON.stringify(failures)).not.toContain(POLAR_TOKEN);
  });
});

describe("fromPolar against an empty Creem store", () => {
  it("matches the golden requests and report", async () => {
    const p = await plan();
    await expect(JSON.stringify(p.requests, null, 2) + "\n").toMatchFileSnapshot(
      join(GOLDEN, "empty-store.requests.json"),
    );
    await expect(JSON.stringify(p.report, null, 2) + "\n").toMatchFileSnapshot(
      join(GOLDEN, "empty-store.report.json"),
    );
  });

  it("keys every object by its Polar id, never by a name", async () => {
    const p = await plan();
    const { objects } = await polarObjects();
    const ids = new Set<string>([
      ...objects.meters.map((m) => m.id),
      ...objects.discounts.map((d) => d.id),
      ...objects.products.flatMap((pr) => [
        pr.id,
        ...pr.prices.map((x) => x.id),
        ...pr.benefits.map((b) => b.id),
      ]),
    ]);
    for (const r of p.requests) expect(ids.has(r.key), r.key).toBe(true);
    for (const i of p.report.items) expect(i.key).toMatch(UUID);
    const body = JSON.stringify(p.requests);
    for (const [, key] of body.matchAll(/"(?:externalId|meterExternalId)":"([^"]+)"/g))
      expect(ids.has(key), key).toBe(true);
  });

  it("maps a meter's top-level `name eq` clause to its event name and the other clauses to Creem's operators", async () => {
    const p = await plan();
    expect(request(p, ID.meterApiCalls)).toEqual({
      type: "upsert_meter",
      key: ID.meterApiCalls,
      request: {
        createMeterApiRequestDto: {
          externalId: ID.meterApiCalls,
          name: "API calls",
          eventName: "api.call",
          aggregation: "count",
          filter: {
            conjunction: "and",
            clauses: [{ property: "tier", operator: "not_equals", value: "free" }],
          },
          unitLabel: "API calls",
        },
      },
    });
    expect(item(p, ID.meterApiCalls).warnings.map((w) => w.code)).toEqual(["unit_label_from_name"]);
  });

  it("uses a meter's custom unit label and maps its aggregation property", async () => {
    const p = await plan();
    const r = request(p, ID.meterImages);
    expect(r.type === "upsert_meter" && r.request.createMeterApiRequestDto).toEqual({
      externalId: ID.meterImages,
      name: "Image generations",
      eventName: "image.generated",
      aggregation: "sum",
      aggregationProperty: "images",
      unitLabel: "image",
    });
    expect(item(p, ID.meterImages).warnings).toEqual([]);
  });

  it("skips a meter without a `name eq` clause, and one with a nested filter", async () => {
    const p = await plan();
    expect(item(p, ID.meterStorage)).toMatchObject({
      kind: "meter",
      action: "skip",
      reason: { code: "meter_filter_unsupported" },
    });
    expect(item(p, ID.meterNested)).toMatchObject({
      action: "skip",
      reason: { code: "meter_filter_unsupported" },
    });
    expect(p.requests.some((r) => r.key === ID.meterStorage || r.key === ID.meterNested)).toBe(
      false,
    );
  });

  it("maps a fixed and a metered price to a product with a postpaid usage price on the meter", async () => {
    const p = await plan();
    expect(productBody(p, ID.productUsage)).toMatchObject({
      externalId: ID.productUsage,
      name: "Pro with usage",
      price: 2000,
      currency: "USD",
      billingType: "recurring",
      billingPeriod: "every-month",
      usagePrices: [
        {
          meterExternalId: ID.meterApiCalls,
          unitPrice: 0.5,
          cap: 10000,
          settlementMode: "postpaid",
        },
      ],
    });
  });

  it("skips a product with only metered prices", async () => {
    const p = await plan();
    expect(item(p, ID.productMeteredOnly)).toMatchObject({
      action: "skip",
      reason: { code: "usage_price_without_base_price" },
    });
  });

  it("maps pay what you want: one-time keeps it, a subscription gets its minimum as a fixed price", async () => {
    const p = await plan();
    expect(productBody(p, ID.productPwyw)).toMatchObject({
      price: 500,
      billingType: "onetime",
      payWhatYouWant: true,
      suggestedPrice: 1500,
    });
    expect(productBody(p, ID.productPwywRecurring)).toMatchObject({
      price: 1000,
      billingType: "recurring",
    });
    expect(productBody(p, ID.productPwywRecurring)?.payWhatYouWant).toBeUndefined();
    expect(item(p, ID.productPwywRecurring).warnings.map((w) => w.code)).toContain(
      "pwyw_recurring_unsupported",
    );
  });

  it("skips a seat-based product", async () => {
    const p = await plan();
    expect(item(p, ID.productSeats).reason?.code).toBe("seat_pricing_unsupported");
  });

  it("maps free prices to a free one-time product and skips a free subscription", async () => {
    const p = await plan();
    expect(productBody(p, ID.productFree)).toMatchObject({ price: 0, billingType: "onetime" });
    expect(productBody(p, ID.productLegacyFree)).toMatchObject({
      price: 0,
      billingType: "onetime",
    });
    expect(item(p, ID.productFreeRecurring).reason?.code).toBe("free_recurring_unsupported");
  });

  it("maps billing intervals and a trial in days", async () => {
    const p = await plan();
    expect(productBody(p, ID.productYearly)).toMatchObject({
      billingPeriod: "every-year",
      trialPeriodDays: 14,
    });
    expect(productBody(p, ID.productQuarterly)).toMatchObject({
      billingPeriod: "every-three-months",
    });
  });

  it("migrates one currency per product: USD or EUR, the organization's default first", async () => {
    const p = await plan();
    expect(productBody(p, ID.productEur)).toMatchObject({ price: 2000, currency: "USD" });
    expect(item(p, ID.productEur).warnings.map((w) => w.code)).toContain(
      "currency_prices_not_migrated",
    );
    expect(productBody(p, ID.productGbp)).toMatchObject({ price: 2000, currency: "USD" });
    expect(item(p, ID.productPoundOnly).reason?.code).toBe("currency_unsupported");
  });

  it("makes one product per price of a legacy product, and a product group keyed by the product", async () => {
    const p = await plan();
    expect(productBody(p, ID.priceLegacyMonthly)).toMatchObject({
      name: "Legacy Pro - Monthly",
      price: 1000,
      billingPeriod: "every-month",
    });
    expect(productBody(p, ID.priceLegacyYearly)).toMatchObject({
      name: "Legacy Pro - Yearly",
      price: 10000,
      billingPeriod: "every-year",
    });
    expect(item(p, ID.priceLegacyMonthly).source).toEqual({
      type: "price",
      id: ID.priceLegacyMonthly,
      product_id: ID.productLegacy,
    });
    expect(request(p, ID.productLegacy, "upsert_product_group")).toEqual({
      type: "upsert_product_group",
      key: ID.productLegacy,
      request: {
        createProductGroupRequestEntity: {
          externalId: ID.productLegacy,
          name: "Legacy Pro",
          products: [{ externalId: ID.priceLegacyMonthly }, { externalId: ID.priceLegacyYearly }],
        },
      },
    });
    expect(item(p, ID.productLegacy, "product_group").members).toEqual([
      ID.priceLegacyMonthly,
      ID.priceLegacyYearly,
    ]);
  });

  it("maps license-key, note and credit benefits to features keyed by the benefit id", async () => {
    const p = await plan();
    expect(productBody(p, ID.productLicense)?.features).toEqual([
      {
        type: "licenseKey",
        externalId: ID.benefitLicense,
        description: "License key",
        licenseKey: { activationLimit: 3, expiry: { interval: "year", intervalCount: 1 } },
      },
      {
        type: "custom",
        externalId: ID.benefitNote,
        description: "Private community",
        privateNote: "Join the community at https://example.com/community",
      },
    ]);
    const warnings = item(p, ID.productLicense).warnings;
    expect(warnings.map((w) => w.code)).toEqual([
      "license_key_settings_not_migrated",
      "benefit_unsupported",
    ]);
    expect(warnings[0].message).toContain("prefix");
    expect(item(p, ID.productLicense).features).toEqual([ID.benefitLicense, ID.benefitNote]);
    expect(productBody(p, ID.productCredits)?.features).toEqual([
      {
        type: "customerCredits",
        externalId: ID.benefitCredit,
        description: "1,000 image credits",
        customerCredits: {
          amount: "1000",
          unitLabel: "image",
          bucketName: "image",
          resetsEachPeriod: true,
        },
      },
    ]);
    expect(item(p, ID.productCredits).warnings.map((w) => w.code)).toContain(
      "credits_not_spent_by_postpaid",
    );
  });

  it("lists Discord, GitHub and other benefits per product as unsupported", async () => {
    const p = await plan();
    const community = item(p, ID.productCommunity);
    expect(community.action).toBe("create");
    expect(community.warnings.filter((w) => w.code === "benefit_unsupported")).toHaveLength(2);
    expect(productBody(p, ID.productCommunity)?.features).toBeUndefined();
  });

  it("skips archived products, or writes them archived with includeArchived", async () => {
    expect(item(await plan(), ID.productArchived).reason?.code).toBe("archived");
    const p = await plan(emptyCatalog, { includeArchived: true });
    expect(productBody(p, ID.productArchived)).toMatchObject({ status: "archived" });
  });

  it("maps a percentage discount to every migrated product, and says so", async () => {
    const p = await plan();
    const r = request(p, ID.discountPercentage);
    expect(r.type).toBe("upsert_discount");
    const body = r.type === "upsert_discount" ? r.request.createDiscountRequestEntity : undefined;
    const migrated = p.report.items
      .filter((i) => i.kind === "product" && i.action === "create")
      .map((i) => i.key);
    expect(body).toEqual({
      externalId: ID.discountPercentage,
      name: "Launch 25%",
      code: "SAVE25",
      type: "percentage",
      percentage: 25,
      duration: "once",
      appliesToProductExternalIds: migrated,
    });
    expect(item(p, ID.discountPercentage)).toMatchObject({
      kind: "discount",
      name: "SAVE25",
      warnings: [{ code: "applies_to_migrated_products" }],
    });
  });

  it("maps a fixed discount with its duration, redemption limit and end date", async () => {
    const p = await plan();
    const r = request(p, ID.discountFixed);
    expect(r.type === "upsert_discount" && r.request.createDiscountRequestEntity).toMatchObject({
      code: "FIVEOFF",
      type: "fixed",
      amount: 500,
      currency: "USD",
      duration: "repeating",
      durationInMonths: 3,
      maxRedemptions: 100,
      expiryDate: new Date("2027-12-31T23:59:59Z"),
    });
  });

  it("limits a discount to its migrated products, and skips one that starts later or has no code", async () => {
    const p = await plan();
    const r = request(p, ID.discountOneProduct);
    expect(
      r.type === "upsert_discount" &&
        r.request.createDiscountRequestEntity.appliesToProductExternalIds,
    ).toEqual([ID.productLicense]);
    expect(item(p, ID.discountOneProduct).warnings).toEqual([]);
    expect(item(p, ID.discountNextMonth)).toMatchObject({
      action: "skip",
      reason: { code: "start_date_unsupported" },
    });
    expect(item(p, ID.discountNoCode).reason?.code).toBe("discount_code_missing");
  });

  it("maps a downloadables benefit to a file feature, uploading the local copy of each file", async () => {
    const p = await plan(emptyCatalog, { filesDir: LOCAL_FILES });
    expect(request(p, ID.fileGuide)).toEqual({
      type: "upload_file",
      key: ID.fileGuide,
      sourceFileId: ID.fileGuide,
      request: {
        purpose: "product_file",
        filename: "guide.txt",
        contentType: "text/plain",
        size: 41,
        sha256: "gckX7fOAHjRKyOXAC7pXnXQPG0nPrxcwS6bqszFU8xo=",
      },
    });
    expect(productBody(p, ID.productDownload)?.features).toEqual([
      {
        type: "file",
        externalId: ID.benefitDownload,
        description: "Download the guide",
        file: { files: [{ id: `upload:${ID.fileGuide}` }] },
      },
    ]);
    expect(item(p, ID.fileGuide, "file")).toMatchObject({
      action: "create",
      status: "pending",
      source: { type: "file", id: ID.fileGuide, product_id: ID.productDownload },
    });
    const types = p.requests.map((r) => r.type);
    expect(types.lastIndexOf("upsert_meter")).toBeLessThan(types.indexOf("upload_file"));
    expect(types.indexOf("upload_file")).toBeLessThan(types.indexOf("upsert_product"));
  });

  it("skips a file without a local copy, or whose local copy isn't Polar's file", async () => {
    const without = await plan();
    expect(item(without, ID.fileGuide, "file")).toMatchObject({
      action: "skip",
      reason: { code: "file_not_available" },
    });
    expect(item(without, ID.fileGuide, "file").reason?.message).toContain("--polar-files-dir");
    expect(productBody(without, ID.productDownload)?.features).toBeUndefined();
    const docs = polarDocs();
    docs.files.items[0].checksum_sha256_base64 = "AAAA";
    const { objects } = await polarObjects(docs, { filesDir: LOCAL_FILES });
    const mismatched = fromPolar(objects, emptyCatalog, { now: NOW });
    expect(item(mismatched, ID.fileGuide, "file").reason?.code).toBe("file_checksum_mismatch");
  });

  it("lists every fetched Polar object in the report, and what isn't catalog once", async () => {
    const p = await plan();
    const { objects } = await polarObjects();
    const keys = new Set(p.report.items.map((i) => i.key));
    for (const m of objects.meters) expect(keys.has(m.id), m.name).toBe(true);
    for (const d of objects.discounts) expect(keys.has(d.id), d.name).toBe(true);
    for (const pr of objects.products)
      expect(
        keys.has(pr.id) || p.report.items.some((i) => i.source.product_id === pr.id),
        pr.name,
      ).toBe(true);
    expect(p.report.not_migrated.map((n) => n.kind)).toEqual([
      "customers",
      "subscriptions",
      "orders",
      "license_keys",
      "checkout_links",
      "webhooks",
      "benefits",
    ]);
    expect(p.report.source).toEqual({
      provider: "polar",
      store_id: POLAR_ORG_ID,
      store_name: "Polar sandbox",
      currency: "USD",
    });
  });
});

describe("Polar migration against Creem", () => {
  it("validates meters and products together before the first write, then writes meters, products and groups", async () => {
    const creem = fakeCreem();
    const { report } = await migrate(creem);
    expect(report!.summary.failed).toBe(0);
    const first = creem.calls.findIndex(
      (c) => c.method === "POST" && !c.dryRun && c.path !== "/v1/catalog/validate",
    );
    const validate = creem.calls.findIndex((c) => c.path === "/v1/catalog/validate");
    expect(validate).toBeGreaterThanOrEqual(0);
    expect(validate).toBeLessThan(first);
    const kinds = creem.validations()[0].body!.items.map((i: { kind: string }) => i.kind);
    expect(kinds.slice(0, 2)).toEqual(["meter", "meter"]);
    expect(kinds).toContain("product");
    const order = creem.writes().map((c) => c.path);
    expect(order.lastIndexOf("/v1/meters")).toBeLessThan(order.indexOf("/v1/products"));
    expect(order.lastIndexOf("/v1/products")).toBeLessThan(order.indexOf("/v1/product-groups"));
    expect(order.lastIndexOf("/v1/product-groups")).toBeLessThan(order.indexOf("/v1/discounts"));
    expect(creem.state.discounts.map((d) => d.code).sort()).toEqual([
      "FIVEOFF",
      "LICENSE10",
      "SAVE25",
    ]);
    expect(creem.state.meters).toHaveLength(2);
    const usage = creem.state.products.find((pr) => pr.external_id === ID.productUsage)!;
    expect(usage.usage_prices).toEqual([
      expect.objectContaining({ meter_id: creem.state.meters[0].id, settlement_mode: "postpaid" }),
    ]);
  });

  it("dry-runs every write right before it is sent", async () => {
    const creem = fakeCreem();
    await migrate(creem);
    const calls = creem.calls.filter(
      (c) => c.method !== "GET" && c.path !== "/v1/catalog/validate",
    );
    calls.forEach((call, index) => {
      if (call.dryRun) return;
      expect(calls[index - 1]).toMatchObject({ path: call.path, body: call.body, dryRun: true });
    });
  });

  it("finds everything on a second run: every item unchanged and nothing written", async () => {
    const creem = fakeCreem();
    await migrate(creem);
    const writes = creem.writes().length;
    const { checked } = await migrate(creem);
    const planned = checked.report.items.filter((i) => i.action !== "skip");
    expect(planned.length).toBeGreaterThan(0);
    expect(planned.every((i) => i.action === "unchanged")).toBe(true);
    expect(creem.writes()).toHaveLength(writes);
  });

  it("fails a product with a metered price on a store without postpaid usage billing, and writes none of it", async () => {
    const creem = fakeCreem({}, { postpaidUsageBilling: false });
    const { checked, report } = await migrate(creem);
    expect(report).toBeUndefined();
    expect(item(checked, ID.productUsage)).toMatchObject({
      status: "failed",
      error: {
        code: "postpaid_usage_billing_unavailable",
        status: 422,
        hint: "Ask Creem support to enable postpaid usage billing, then run the migration again.",
      },
    });
    expect(creem.writes()).toEqual([]);
    const forced = await migrate(creem, { force: true });
    expect(item({ report: forced.report! }, ID.productUsage).status).toBe("failed");
    expect(creem.writes().some((c) => c.body?.external_id === ID.productUsage)).toBe(false);
    expect(creem.state.products.some((pr) => pr.external_id === ID.productUsage)).toBe(false);
    expect(creem.state.products.some((pr) => pr.external_id === ID.productLicense)).toBe(true);
  });

  it("proposes adopting an unkeyed Creem product with the same name, and PATCHes its key when accepted", async () => {
    const creem = fakeCreem({
      products: [
        productJson("prod_1", { name: "Desktop app license", price: 4900, currency: "USD" }),
      ],
    });
    const pending = await migrate(creem);
    expect(pending.plan.report.proposals).toMatchObject([
      {
        id: `adopt:${ID.productLicense}`,
        decision: "pending",
        candidates: [{ creem_id: "prod_1" }],
      },
    ]);
    expect(item(pending.plan, ID.productLicense).reason?.code).toBe("adoption_unconfirmed");
    const accepted = await migrate(creem, {
      adoption: { [`adopt:${ID.productLicense}`]: "prod_1" },
    });
    expect(item({ report: accepted.report! }, ID.productLicense)).toMatchObject({
      adopted_from: "prod_1",
      status: "done",
    });
    expect(creem.writes()).toContainEqual(
      expect.objectContaining({
        method: "PATCH",
        path: "/v1/products/prod_1",
        body: expect.objectContaining({ external_id: ID.productLicense }),
      }),
    );
  });

  it("proposes adopting an unkeyed Creem discount with the same code", async () => {
    const creem = fakeCreem({
      discounts: [
        {
          id: "disc_1",
          object: "discount",
          mode: "test",
          status: "active",
          name: "Old launch code",
          code: "SAVE25",
          type: "percentage",
          percentage: 25,
          duration: "once",
          applies_to_products: [],
          redeem_count: 0,
          external_id: null,
        },
      ],
    });
    const { plan: planned } = await migrate(creem);
    expect(planned.report.proposals).toContainEqual(
      expect.objectContaining({
        id: `adopt:${ID.discountPercentage}`,
        kind: "discount",
        candidates: [expect.objectContaining({ creem_id: "disc_1" })],
      }),
    );
    expect(item(planned, ID.discountPercentage).reason?.code).toBe("adoption_unconfirmed");
  });

  it("uploads a file once, attaches it, and finds it by its SHA-256 on the next run", async () => {
    const creem = fakeCreem();
    const first = await migrate(creem, { filesDir: LOCAL_FILES });
    expect(item({ report: first.report! }, ID.fileGuide, "file").status).toBe("done");
    expect(first.slotPosts.map((s) => s.file.toString())).toEqual([
      "Polar sandbox fixture file for ENG-2405.\n",
    ]);
    const product = creem.state.products.find((pr) => pr.external_id === ID.productDownload)!;
    expect(product.features).toEqual([
      expect.objectContaining({ type: "file", external_id: ID.benefitDownload }),
    ]);
    const second = await migrate(creem, { filesDir: LOCAL_FILES });
    expect(item(second.checked, ID.fileGuide, "file")).toMatchObject({ action: "unchanged" });
    expect(item(second.checked, ID.productDownload).action).toBe("unchanged");
    expect(second.slotPosts).toEqual([]);
  });

  it("keeps the merchant's own features and usage prices of the types it writes", async () => {
    const creem = fakeCreem();
    await migrate(creem);
    const license = creem.state.products.find((pr) => pr.external_id === ID.productLicense)!;
    license.features.push({
      id: "feat_own",
      type: "licenseKey",
      description: "Merchant's own key",
      external_id: null,
      license_key: { activation_limit: 1, expiry: null },
    });
    license.name = "Renamed in Creem";
    await migrate(creem);
    const after = creem.state.products.find((pr) => pr.external_id === ID.productLicense)!;
    expect(after.name).toBe("Desktop app license");
    expect(after.features.map((f: { id: string }) => f.id)).toContain("feat_own");
  });

  it("fails a product whose meter failed in the run, and goes on", async () => {
    const creem = fakeCreem();
    creem.refuse(ID.meterApiCalls, 409, "meter_name_taken");
    const { checked } = await migrate(creem);
    expect(item(checked, ID.meterApiCalls).status).toBe("failed");
    const forced = await migrate(creem, { force: true });
    expect(item({ report: forced.report! }, ID.productUsage).status).toBe("failed");
    expect(item({ report: forced.report! }, ID.productLicense).status).toBe("done");
  });
});

describe("creem migrate polar", () => {
  const base = ["migrate", "polar", "--polar-token", POLAR_TOKEN, "--polar-server", "sandbox"];
  function setup(options: { isTTY?: boolean } = {}) {
    const polar = polarFetch();
    vi.stubGlobal("fetch", polar.fetcher);
    const creem = fakeCreem();
    const h = harness(creem.client, { isTTY: options.isTTY ?? false });
    return { polar, creem, h };
  }

  it("fails before any fetch without a token or approval", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    vi.stubEnv("POLAR_ACCESS_TOKEN", "");
    const h = harness();
    expect((await h.run(["migrate", "polar"])).code).toBe(2);
    const noToken = await h.run(["migrate", "polar", "--json"]);
    expect(noToken.code).toBe(2);
    expect(JSON.parse(noToken.stderr).error.message).toContain("--polar-token");
    expect(
      (
        await h.run([
          "migrate",
          "polar",
          "--json",
          "--polar-token",
          "x",
          "--polar-server",
          "staging",
        ])
      ).code,
    ).toBe(2);
    const missingDir = await h.run([
      "migrate",
      "polar",
      "--json",
      "--polar-token",
      "x",
      "--polar-files-dir",
      "/nonexistent/polar-files",
    ]);
    expect(missingDir.code).toBe(2);
    expect(JSON.parse(missingDir.stderr).error.message).toContain("--polar-files-dir");
    expect(fetcher).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it("--json prints the plan as a versioned report and writes nothing", async () => {
    const { creem, h } = setup();
    const r = await h.run(["--json", ...base]);
    expect(r.code, r.stderr).toBe(0);
    const report = JSON.parse(r.stdout);
    expect(report).toMatchObject({
      schema: "creem.migration_report",
      version: 1,
      mode: "plan",
      source: { provider: "polar", store_id: POLAR_ORG_ID },
    });
    expect(creem.writes()).toEqual([]);
  });

  it("reads the token from POLAR_ACCESS_TOKEN, and never sends it to Creem", async () => {
    const { creem, h, polar } = setup();
    vi.stubEnv("POLAR_ACCESS_TOKEN", POLAR_TOKEN);
    const r = await h.run(["--json", "migrate", "polar", "--polar-server", "sandbox", "--yes"]);
    vi.unstubAllEnvs();
    expect(r.code, r.stderr).toBe(0);
    expect(polar.requests.length).toBeGreaterThan(0);
    expect(JSON.stringify(creem.calls)).not.toContain(POLAR_TOKEN);
    expect(r.stdout + r.stderr).not.toContain(POLAR_TOKEN);
  });

  it("--yes runs the plan, and a second run writes nothing", async () => {
    const { creem, h } = setup();
    const first = await h.run(["--json", ...base, "--yes"]);
    expect(first.code, first.stderr).toBe(0);
    expect(JSON.parse(first.stdout)).toMatchObject({ mode: "run", summary: { failed: 0 } });
    const writes = creem.writes().length;
    const second = await h.run(["--json", ...base, "--yes"]);
    expect(second.code, second.stderr).toBe(0);
    expect(JSON.parse(second.stdout).summary).toMatchObject({ create: 0, update: 0 });
    expect(creem.writes()).toHaveLength(writes);
  });

  it("prints the plan with meters and says what isn't migrated", async () => {
    const { h } = setup();
    const r = await h.run([...base, "--dry-run"]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain("Polar → Creem");
    expect(r.stdout).toContain("Meters");
    expect(r.stdout).toContain(ID.meterApiCalls);
    expect(r.stdout).toContain("Not migrated: customers");
  });
});

/** The fixtures with one change, for a run after Polar changed. */
function docsWith(change: (docs: ReturnType<typeof polarDocs>) => void) {
  const docs = polarDocs();
  change(docs);
  return docs;
}
const polarMeter = (docs: ReturnType<typeof polarDocs>, id: string) =>
  docs.meters.items.find((m) => m.id === id)!;
const polarProduct = (docs: ReturnType<typeof polarDocs>, id: string) =>
  docs.products.items.find((p) => p.id === id)!;
/** Bills a Polar product, and its prices, every `count` `unit`s. */
const billedEvery = (docs: ReturnType<typeof polarDocs>, id: string, unit: string, count = 1) => {
  const product = polarProduct(docs, id);
  product.recurring_interval = unit;
  product.recurring_interval_count = count;
  for (const price of product.prices) {
    price.recurring_interval = unit;
    (price as Record<string, unknown>).recurring_interval_count = count;
  }
};

describe("ENG-2405 review: stored meters", () => {
  it("keeps a stored meter's unit label for its credit features, and warns that Polar's differs", async () => {
    const creem = fakeCreem();
    await migrate(creem);
    const docs = docsWith((d) => {
      polarMeter(d, ID.meterImages).custom_label = "picture";
    });
    const { plan: p, checked } = await migrate(creem, { docs });
    const meter = request(p, ID.meterImages);
    expect(
      meter.type === "upsert_meter" && meter.request.createMeterApiRequestDto,
    ).not.toHaveProperty("unitLabel");
    expect(item(p, ID.meterImages).warnings).toContainEqual(
      expect.objectContaining({ code: "unit_label_not_writable" }),
    );
    expect(productBody(p, ID.productCredits)?.features).toContainEqual(
      expect.objectContaining({
        customerCredits: expect.objectContaining({ unitLabel: "image", bucketName: "image" }),
      }),
    );
    expect(item(checked, ID.productCredits).action).toBe("unchanged");
    expect(item(checked, ID.meterImages).action).toBe("unchanged");
  });

  it("fails a stored meter whose event name changed in Polar, and the products priced on it", async () => {
    const creem = fakeCreem();
    await migrate(creem);
    const writes = creem.writes().length;
    const docs = docsWith((d) => {
      polarMeter(d, ID.meterApiCalls).filter.clauses[0].value = "api.request";
    });
    const { plan: p, checked, report } = await migrate(creem, { docs });
    expect(item(p, ID.meterApiCalls)).toMatchObject({
      status: "failed",
      error: { code: "meter_event_name_changed" },
    });
    expect(item(p, ID.meterApiCalls).error?.message).toContain("api.call");
    expect(item(p, ID.meterApiCalls).error?.message).toContain("api.request");
    expect(item(checked, ID.productUsage)).toMatchObject({
      status: "failed",
      error: { code: "dependency_failed" },
    });
    expect(p.requests.some((r) => r.key === ID.meterApiCalls || r.key === ID.productUsage)).toBe(
      false,
    );
    expect(report).toBeUndefined();
    expect(creem.writes()).toHaveLength(writes);
  });
});

describe("ENG-2405 review: the check", () => {
  it("reports the changes Creem's dry run names for an adopted product, next to its key", async () => {
    const creem = fakeCreem({
      products: [
        productJson("prod_1", { name: "Desktop app license", price: 4900, currency: "USD" }),
      ],
    });
    const { checked } = await migrate(creem, {
      adoption: { [`adopt:${ID.productLicense}`]: "prod_1" },
    });
    expect(item(checked, ID.productLicense).changes).toEqual(
      expect.arrayContaining(["external_id", "description", "features"]),
    );
  });

  it("refuses a postpaid usage price beyond the first 100 validate items, and writes nothing", async () => {
    const creem = fakeCreem({}, { postpaidUsageBilling: false });
    const docs = docsWith((d) => {
      const free = polarProduct(d, ID.productFree);
      const clones = Array.from({ length: 105 }, (_, i) => {
        const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
        return { ...structuredClone(free), id, name: `Free kit ${i}` };
      });
      d.products.items.unshift(...clones);
    });
    const { checked, report } = await migrate(creem, { docs });
    expect(creem.validations().length).toBeGreaterThan(1);
    expect(item(checked, ID.productUsage)).toMatchObject({
      status: "failed",
      error: { code: "postpaid_usage_billing_unavailable" },
    });
    expect(report).toBeUndefined();
    expect(creem.writes()).toEqual([]);
  });

  it("fails the products priced on a new meter Creem's check refuses", async () => {
    const creem = fakeCreem();
    creem.refuse(ID.meterApiCalls, 409, "meter_name_taken");
    const { checked } = await migrate(creem);
    expect(item(checked, ID.productUsage)).toMatchObject({
      status: "failed",
      error: { code: "dependency_failed" },
    });
    expect(item(checked, ID.productUsage).error?.message).toContain(ID.meterApiCalls);
  });
});

describe("ENG-2405 review: reasons and report", () => {
  it("skips a product with a free base price and a metered price as a usage price without base price", async () => {
    const docs = docsWith((d) => {
      const fixed = polarProduct(d, ID.productUsage).prices[0];
      fixed.amount_type = "free";
      delete fixed.price_amount;
    });
    const { objects } = await polarObjects(docs);
    const p = fromPolar(objects, emptyCatalog, { now: NOW });
    expect(item(p, ID.productUsage).reason?.code).toBe("usage_price_without_base_price");
  });

  it("leaves the report's currency null when the organization has no default currency", async () => {
    const docs = docsWith((d) => {
      d.organizations.items[0].default_presentment_currency = null;
    });
    const { objects } = await polarObjects(docs);
    expect(fromPolar(objects, emptyCatalog, { now: NOW }).report.source.currency).toBeNull();
  });

  it("refuses a --polar-server that is only a prototype key", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const h = harness();
    const r = await h.run([
      "migrate",
      "polar",
      "--json",
      "--polar-token",
      "x",
      "--polar-server",
      "toString",
    ]);
    expect(r.code).toBe(2);
    expect(JSON.parse(r.stderr).error.message).toContain("--polar-server");
  });
});

/** The fixtures with a second product, the free one, granting the guide file too. */
const sharedFileDocs = () =>
  docsWith((d) => {
    const download = polarProduct(d, ID.productDownload);
    polarProduct(d, ID.productFree).benefits = [
      {
        ...structuredClone(download.benefits[0]),
        id: "00000000-0000-4000-8000-00000000d003",
        description: "The guide, free",
      },
    ];
  });

describe("ENG-2405 review: shared files", () => {
  it("uploads a file two products share when only one of them is refused, and attaches it to the other", async () => {
    const creem = fakeCreem();
    creem.refuse(ID.productFree, 422, "unprocessable");
    const { report } = await migrate(creem, {
      docs: sharedFileDocs(),
      filesDir: LOCAL_FILES,
      force: true,
    });
    expect(item({ report: report! }, ID.productFree).status).toBe("failed");
    expect(item({ report: report! }, ID.productDownload).status).toBe("done");
    expect(item({ report: report! }, ID.fileGuide, "file").status).toBe("done");
    const download = creem.state.products.find((pr) => pr.external_id === ID.productDownload)!;
    expect(download.features[0].file.files).toHaveLength(1);
  });

  it("reuses a file another product holds on a resumed run, instead of uploading it again", async () => {
    const creem = fakeCreem();
    creem.refuse(ID.productFree, 422, "unprocessable");
    await migrate(creem, { docs: sharedFileDocs(), filesDir: LOCAL_FILES, force: true });
    creem.allow(ID.productFree);
    const second = await migrate(creem, { docs: sharedFileDocs(), filesDir: LOCAL_FILES });
    expect(second.slotPosts).toEqual([]);
    expect(item(second.plan, ID.fileGuide, "file").action).toBe("unchanged");
    const download = creem.state.products.find((pr) => pr.external_id === ID.productDownload)!;
    const free = creem.state.products.find((pr) => pr.external_id === ID.productFree)!;
    expect(free.features[0].file.files.map((f: { id: string }) => f.id)).toEqual(
      download.features[0].file.files.map((f: { id: string }) => f.id),
    );
    expect(creem.state.files).toHaveLength(1);
  });

  it("warns about a downloadables benefit whose files are all archived, and gives an archived file its own reason", async () => {
    const docs = docsWith((d) => {
      polarProduct(d, ID.productDownload).benefits[0].properties.archived = {
        [ID.fileGuide]: true,
      };
    });
    const { objects } = await polarObjects(docs, { filesDir: LOCAL_FILES });
    const p = fromPolar(objects, emptyCatalog, { now: NOW });
    expect(item(p, ID.productDownload).warnings).toContainEqual(
      expect.objectContaining({ code: "benefit_files_archived" }),
    );
    expect(item(p, ID.fileGuide, "file").reason?.code).toBe("file_archived");
  });
});

describe("ENG-2405 review: a repeating discount counts billing cycles in Creem", () => {
  /** The fixtures with FIVEOFF repeating for `months` months on the given Polar products. */
  const repeating = (months: number, productIds: string[]) =>
    docsWith((d) => {
      const fiveOff = d.discounts.items.find((x) => x.id === ID.discountFixed)!;
      fiveOff.duration_in_months = months;
      fiveOff.products = productIds.map((id) => polarProduct(d, id));
    });
  const planWith = async (docs: ReturnType<typeof polarDocs>) =>
    fromPolar((await polarObjects(docs)).objects, emptyCatalog, { now: NOW });
  const discountBody = (p: MigrationPlan) => {
    const r = request(p, ID.discountFixed);
    return r?.type === "upsert_discount" ? r.request.createDiscountRequestEntity : undefined;
  };
  const narrowed = (p: MigrationPlan) =>
    item(p, ID.discountFixed).warnings.find((w) => w.code === "discount_products_narrowed");

  it("sends a 100% forever discount as repeating for 1200 billing cycles, as Creem asks", async () => {
    const docs = docsWith((d) => {
      const full = d.discounts.items.find((x) => x.id === ID.discountPercentage)!;
      Object.assign(full, { basis_points: 10000, duration: "forever", duration_in_months: null });
    });
    const p = await planWith(docs);
    const r = request(p, ID.discountPercentage);
    expect(r?.type === "upsert_discount" && r.request.createDiscountRequestEntity).toMatchObject({
      percentage: 100,
      duration: "repeating",
      durationInMonths: 1200,
    });
    expect(item(p, ID.discountPercentage).warnings).toContainEqual(
      expect.objectContaining({ code: "discount_forever_repeating" }),
    );
  });

  it("sends 3 months on a monthly product as 3 cycles", async () => {
    const p = await planWith(repeating(3, [ID.productCredits]));
    expect(discountBody(p)).toMatchObject({
      duration: "repeating",
      durationInMonths: 3,
      appliesToProductExternalIds: [ID.productCredits],
    });
    expect(narrowed(p)).toBeUndefined();
  });

  it("sends 24 months on a yearly product as 2 cycles", async () => {
    const p = await planWith(repeating(24, [ID.productYearly]));
    expect(discountBody(p)).toMatchObject({
      durationInMonths: 2,
      appliesToProductExternalIds: [ID.productYearly],
    });
  });

  it("sends 3 months on a yearly product as 1 cycle: Polar discounts every charge that starts within them", async () => {
    const p = await planWith(repeating(3, [ID.productYearly]));
    expect(discountBody(p)).toMatchObject({
      durationInMonths: 1,
      appliesToProductExternalIds: [ID.productYearly],
    });
    expect(narrowed(p)).toBeUndefined();
  });

  it("sends 13 months on a yearly product as 2 cycles", async () => {
    const p = await planWith(repeating(13, [ID.productYearly]));
    expect(discountBody(p)).toMatchObject({ durationInMonths: 2 });
  });

  it("skips a discount whose products are all billed in weeks or days", async () => {
    const docs = repeating(3, [ID.productCredits]);
    billedEvery(docs, ID.productCredits, "week");
    const p = await planWith(docs);
    expect(request(p, ID.discountFixed)).toBeUndefined();
    expect(item(p, ID.discountFixed)).toMatchObject({
      action: "skip",
      reason: {
        code: "duration_unsupported",
        message: expect.stringContaining("billing cycles"),
      },
    });
  });

  it("narrows 12 months on monthly and yearly products to the larger group, and names the rest", async () => {
    const p = await planWith(
      repeating(12, [ID.productCredits, ID.productPwywRecurring, ID.productYearly]),
    );
    expect(discountBody(p)).toMatchObject({
      durationInMonths: 12,
      appliesToProductExternalIds: [ID.productCredits, ID.productPwywRecurring],
    });
    expect(narrowed(p)?.message).toContain(ID.productYearly);
    expect(narrowed(p)?.message).not.toContain(ID.productCredits);
  });

  it("keeps the yearly products when they are the larger group", async () => {
    const p = await planWith(repeating(12, [ID.productYearly, ID.productLegacy]));
    expect(discountBody(p)).toMatchObject({
      durationInMonths: 1,
      appliesToProductExternalIds: [ID.productYearly, ID.priceLegacyYearly],
    });
    expect(narrowed(p)?.message).toContain(ID.priceLegacyMonthly);
    expect(narrowed(p)?.message).toContain("lasts 1 billing cycle,");
    expect(narrowed(p)?.message).not.toContain("1 cycles");
  });

  it("keeps the monthly products on a tie", async () => {
    const p = await planWith(repeating(12, [ID.productYearly, ID.productCredits]));
    expect(discountBody(p)).toMatchObject({
      durationInMonths: 12,
      appliesToProductExternalIds: [ID.productCredits],
    });
    expect(narrowed(p)?.message).toContain(ID.productYearly);
  });

  it("keeps a one-time product next to the group it keeps", async () => {
    const p = await planWith(repeating(3, [ID.productLicense, ID.productYearly]));
    expect(discountBody(p)).toMatchObject({
      durationInMonths: 1,
      appliesToProductExternalIds: [ID.productLicense, ID.productYearly],
    });
    expect(narrowed(p)).toBeUndefined();
  });

  it("keeps only a one-time product, and says so without cycles of the products it keeps", async () => {
    const docs = repeating(3, [ID.productLicense, ID.productCredits]);
    billedEvery(docs, ID.productCredits, "week");
    const p = await planWith(docs);
    expect(discountBody(p)).toMatchObject({
      appliesToProductExternalIds: [ID.productLicense],
    });
    const message = narrowed(p)!.message;
    expect(message).toContain(ID.productCredits);
    expect(message).not.toContain("on the products it keeps");
    expect(message).not.toMatch(/lasts \d+/);
  });

  it("finds a narrowed discount unchanged on a second run", async () => {
    const docs = repeating(12, [ID.productCredits, ID.productPwywRecurring, ID.productYearly]);
    const creem = fakeCreem();
    await migrate(creem, { docs });
    const writes = creem.writes().length;
    const { checked } = await migrate(creem, { docs });
    expect(item(checked, ID.discountFixed).action).toBe("unchanged");
    expect(creem.writes()).toHaveLength(writes);
  });

  it("takes a product the rule narrows away off a stored discount", async () => {
    const docs = repeating(12, [ID.productCredits, ID.productPwywRecurring, ID.productYearly]);
    const creem = fakeCreem();
    await migrate(creem, { docs });
    const yearly = creem.state.products.find((pr) => pr.external_id === ID.productYearly)!;
    const stored = creem.state.discounts.find((d) => d.external_id === ID.discountFixed)!;
    stored.applies_to_products.push(yearly.id);
    const { checked } = await migrate(creem, { docs });
    expect(item(checked, ID.discountFixed).action).toBe("update");
    const keys = stored.applies_to_products.map(
      (id: string) => creem.state.products.find((pr) => pr.id === id)!.external_id,
    );
    expect(keys).toEqual([ID.productCredits, ID.productPwywRecurring]);
    expect(stored.duration_in_months).toBe(12);
  });
});

describe("ENG-2405 review: a repeating discount waits for the products its count depends on", () => {
  /** The fixtures with FIVEOFF repeating for `months` months on the given Polar products. */
  const repeating = (
    months: number,
    productIds: string[],
    change?: (d: ReturnType<typeof polarDocs>) => void,
  ) =>
    docsWith((d) => {
      change?.(d);
      const fiveOff = d.discounts.items.find((x) => x.id === ID.discountFixed)!;
      fiveOff.duration_in_months = months;
      fiveOff.products = productIds.map((id) => polarProduct(d, id));
    });
  const productId = (creem: ReturnType<typeof fakeCreem>, key: string) =>
    creem.state.products.find((pr) => pr.external_id === key)!.id;
  const storedFiveOff = (creem: ReturnType<typeof fakeCreem>) =>
    creem.state.discounts.find((d) => d.external_id === ID.discountFixed)!;
  const failWrites = (creem: ReturnType<typeof fakeCreem>, keys: string[]) =>
    creem.fail(
      (c) =>
        c.path.startsWith("/v1/products") &&
        c.dryRun !== true &&
        c.method !== "GET" &&
        keys.includes(c.body?.external_id as string),
      422,
      { code: "invalid_request", message: "Refused." },
    );

  it("doesn't write the discount when the products of the group it keeps failed to create", async () => {
    const creem = fakeCreem();
    const monthly = [ID.productCredits, ID.productPwywRecurring];
    failWrites(creem, monthly);
    // Run 1: on the yearly product only, 1 cycle; the monthly products fail.
    await migrate(creem, { docs: repeating(12, [ID.productYearly]), force: true });
    expect(storedFiveOff(creem)).toMatchObject({ duration_in_months: 1 });
    // Run 2: the monthly group wins (12 cycles) and takes the yearly product off.
    // The other discounts are renamed, so they have something to write.
    const others: string[] = [ID.discountOneProduct, ID.discountPercentage];
    const { report } = await migrate(creem, {
      docs: repeating(12, [ID.productYearly, ...monthly], (d) => {
        for (const x of d.discounts.items) if (others.includes(x.id)) x.name = `${x.name} 2`;
      }),
      force: true,
    });
    expect(item({ report: report! }, ID.discountFixed)).toMatchObject({
      status: "failed",
      error: { code: "dependency_failed", message: expect.stringContaining(ID.productCredits) },
    });
    expect(storedFiveOff(creem)).toMatchObject({
      duration_in_months: 1,
      applies_to_products: [productId(creem, ID.productYearly)],
    });
    // An unrelated discount, and one without a cycle count, still write.
    expect(item({ report: report! }, ID.discountOneProduct).status).toBe("done");
    expect(item({ report: report! }, ID.discountPercentage)).toMatchObject({ status: "done" });
    expect(item({ report: report! }, ID.discountPercentage).warnings.map((w) => w.code)).toContain(
      "product_not_written",
    );
  });

  it("writes the discount on its other products when a new one-time product failed: its one payment doesn't set the count", async () => {
    const creem = fakeCreem();
    failWrites(creem, [ID.productLicense]);
    const { report } = await migrate(creem, {
      docs: repeating(3, [ID.productCredits, ID.productLicense]),
      force: true,
    });
    expect(item({ report: report! }, ID.productLicense).status).toBe("failed");
    expect(item({ report: report! }, ID.discountFixed)).toMatchObject({ status: "done" });
    expect(item({ report: report! }, ID.discountFixed).warnings).toContainEqual({
      code: "product_not_written",
      message: expect.stringContaining(ID.productLicense),
    });
    expect(storedFiveOff(creem)).toMatchObject({
      duration_in_months: 3,
      applies_to_products: [productId(creem, ID.productCredits)],
    });
  });

  it("doesn't write the discount when the update that changes its product's billing period is refused", async () => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(24, [ID.productYearly]) });
    expect(storedFiveOff(creem)).toMatchObject({ duration_in_months: 2 });
    failWrites(creem, [ID.productYearly]);
    const { report } = await migrate(creem, {
      docs: repeating(24, [ID.productYearly], (d) => billedEvery(d, ID.productYearly, "month")),
      force: true,
    });
    expect(item({ report: report! }, ID.productYearly).status).toBe("failed");
    expect(item({ report: report! }, ID.discountFixed)).toMatchObject({
      status: "failed",
      error: { code: "dependency_failed", message: expect.stringContaining(ID.productYearly) },
    });
    expect(storedFiveOff(creem)).toMatchObject({ duration_in_months: 2 });
  });

  it("is refused by the check too when Creem's check refuses one of its products", async () => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(24, [ID.productYearly]) });
    creem.refuse(ID.productYearly, 409, "billing_period_fixed", "Subscribers exist.");
    const { checked } = await migrate(creem, {
      docs: repeating(24, [ID.productYearly], (d) => billedEvery(d, ID.productYearly, "month")),
    });
    expect(item(checked, ID.discountFixed)).toMatchObject({
      status: "failed",
      error: { code: "dependency_failed", message: expect.stringContaining(ID.productYearly) },
    });
  });

  it("doesn't write a stored discount's new count when none of the products it names was written", async () => {
    const creem = fakeCreem();
    failWrites(creem, [ID.productLicense]);
    // Run 1: 12 months on the yearly product only, 1 cycle; the one-time license product fails.
    await migrate(creem, { docs: repeating(12, [ID.productYearly]), force: true });
    const y = productId(creem, ID.productYearly);
    expect(storedFiveOff(creem)).toMatchObject({ duration_in_months: 1, applies_to_products: [y] });
    // Run 2: Polar applies it to the one-time product only, which fails again.
    const { report } = await migrate(creem, {
      docs: repeating(12, [ID.productLicense]),
      force: true,
    });
    expect(storedFiveOff(creem)).toMatchObject({ duration_in_months: 1, applies_to_products: [y] });
    expect(item({ report: report! }, ID.discountFixed)).toMatchObject({
      status: "failed",
      error: { code: "dependency_failed" },
    });
  });
});

describe("ENG-2405 review: a repeating discount checks every stored product against its count", () => {
  /** FIVEOFF for `months` months on the given products; the PWYW subscription is billed yearly. */
  const repeating = (
    months: number,
    productIds: string[],
    change?: (d: ReturnType<typeof polarDocs>) => void,
  ) =>
    docsWith((d) => {
      billedEvery(d, ID.productPwywRecurring, "year");
      change?.(d);
      const fiveOff = d.discounts.items.find((x) => x.id === ID.discountFixed)!;
      fiveOff.duration_in_months = months;
      fiveOff.products = productIds.map((id) => polarProduct(d, id));
    });
  const A = ID.productCredits;
  const Y1 = ID.productYearly;
  const Y2 = ID.productPwywRecurring;
  const storedFiveOff = (creem: ReturnType<typeof fakeCreem>) =>
    creem.state.discounts.find((d) => d.external_id === ID.discountFixed)!;
  const keysOn = (creem: ReturnType<typeof fakeCreem>) =>
    storedFiveOff(creem).applies_to_products.map(
      (id: string) => creem.state.products.find((pr) => pr.id === id)!.external_id,
    );

  it.each([
    ["leaves Polar's discount", (d: ReturnType<typeof polarDocs>) => d],
    [
      "is archived in Polar and skipped",
      (d: ReturnType<typeof polarDocs>) => {
        polarProduct(d, Y2).is_archived = true;
        return d;
      },
    ],
  ])("takes a stored yearly product off when it %s and the count changes", async (_, change) => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(12, [A, Y1, Y2]) });
    expect(storedFiveOff(creem).duration_in_months).toBe(1);
    expect(keysOn(creem)).toEqual([Y1, Y2]);
    const { report } = await migrate(creem, { docs: repeating(12, [A, Y1], change) });
    expect(item({ report: report! }, ID.discountFixed).status).toBe("done");
    expect(storedFiveOff(creem).duration_in_months).toBe(12);
    expect(keysOn(creem)).toEqual([A]);
    expect(
      item({ report: report! }, ID.discountFixed).warnings.find(
        (w) => w.code === "discount_products_narrowed",
      )?.message,
    ).toContain(Y2);
  });

  it.each([
    ["without a key", null],
    ["with a key of its own", "merchant_yearly"],
  ])(
    "keeps a product the merchant added in Creem %s, and warns when its cycles give another count",
    async (_, externalId) => {
      const creem = fakeCreem();
      await migrate(creem, { docs: repeating(12, [A]) });
      creem.state.products.push(
        productJson("prod_merchant_yearly", {
          billing_type: "recurring",
          billing_period: "every-year",
          currency: "USD",
          external_id: externalId,
        }),
      );
      storedFiveOff(creem).applies_to_products.push("prod_merchant_yearly");
      const { report } = await migrate(creem, { docs: repeating(12, [A]) });
      expect(storedFiveOff(creem).applies_to_products).toContain("prod_merchant_yearly");
      expect(item({ report: report! }, ID.discountFixed).warnings).toContainEqual({
        code: "discount_product_kept",
        message: expect.stringContaining("prod_merchant_yearly"),
      });
    },
  );

  it("keeps a redeemed discount's count on the products it fits, and says how to get the new count", async () => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(12, [A]) });
    // Y1 and Y2 got the stored 12 cycles too, then a buyer redeemed the discount.
    Object.assign(storedFiveOff(creem), {
      applies_to_products: [A, Y1, Y2].map(
        (k) => creem.state.products.find((pr) => pr.external_id === k)!.id,
      ),
      redeem_count: 1,
    });
    // Polar now applies it to all three: the yearly group wins, 1 cycle, which Creem refuses.
    const { checked, report } = await migrate(creem, { docs: repeating(12, [A, Y1, Y2]) });
    expect(item(checked, ID.discountFixed).status).toBe("pending");
    expect(item({ report: report! }, ID.discountFixed).status).toBe("done");
    expect(storedFiveOff(creem).duration_in_months).toBe(12);
    expect(keysOn(creem)).toEqual([A]);
    const warnings = item({ report: report! }, ID.discountFixed).warnings;
    expect(warnings).toContainEqual({
      code: "discount_count_kept",
      message: expect.stringMatching(
        /has been redeemed, so its 12 billing cycles can't change to 1 billing cycle .*create a new discount code/,
      ),
    });
    const narrowed = warnings.find((w) => w.code === "discount_products_narrowed")!.message;
    expect(narrowed).toContain("it lasts 12 billing cycles");
    expect(narrowed).toContain(`${Y1} (12 months are 1 billing cycle of 12 months)`);
    expect(narrowed).toContain(Y2);
  });

  it("keeps a redeemed discount's count when only a one-time product fits it", async () => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(3, [A]) });
    storedFiveOff(creem).redeem_count = 1;
    // Polar now applies it to a yearly product (1 cycle) and the one-time license product.
    const { checked, report } = await migrate(creem, {
      docs: repeating(3, [Y1, ID.productLicense]),
    });
    expect(item(checked, ID.discountFixed).status).toBe("pending");
    expect(item({ report: report! }, ID.discountFixed).status).toBe("done");
    expect(storedFiveOff(creem).duration_in_months).toBe(3);
    expect(keysOn(creem)).toContain(ID.productLicense);
    expect(keysOn(creem)).not.toContain(Y1);
  });

  it("writes nothing when Creem refuses the update of a redeemed discount no product fits, and shows the hint", async () => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(12, [A, Y1, Y2]) });
    // 1 cycle on the yearly products, and on A, which the merchant added in Creem.
    storedFiveOff(creem).applies_to_products.push(
      creem.state.products.find((pr) => pr.external_id === A)!.id,
    );
    storedFiveOff(creem).redeem_count = 1;
    const docs = repeating(12, [A]);
    const { checked, report } = await migrate(creem, { docs });
    expect(report).toBeUndefined();
    expect(item(checked, ID.discountFixed)).toMatchObject({
      status: "failed",
      error: { code: "discount_redeemed", status: 409 },
    });
    const before = creem.writes().length;
    const forced = await migrate(creem, { docs, force: true });
    expect(item({ report: forced.report! }, ID.discountFixed)).toMatchObject({
      status: "failed",
      error: { code: "discount_redeemed", hint: expect.stringContaining("new discount code") },
    });
    expect(
      creem
        .writes()
        .slice(before)
        .filter((c) => c.path.startsWith("/v1/discounts")),
    ).toEqual([]);
    expect(storedFiveOff(creem).duration_in_months).toBe(1);
    // No product left before the refused update.
    expect(keysOn(creem)).toEqual([Y1, Y2, A]);
  });
});

const A = ID.productCredits;
const Y = ID.productPwywRecurring;
const O = ID.productLicense;
/** FIVEOFF repeating for `months` months on the given Polar products. */
const repeating = (
  months: number,
  productIds: string[],
  change?: (d: ReturnType<typeof polarDocs>) => void,
) =>
  docsWith((d) => {
    change?.(d);
    const fiveOff = d.discounts.items.find((x) => x.id === ID.discountFixed)!;
    fiveOff.duration_in_months = months;
    fiveOff.products = productIds.map((id) => polarProduct(d, id));
  });
const storedFiveOff = (creem: ReturnType<typeof fakeCreem>) =>
  creem.state.discounts.find((d) => d.external_id === ID.discountFixed)!;
const stored = (creem: ReturnType<typeof fakeCreem>, key: string) =>
  creem.state.products.find((pr) => pr.external_id === key)!;
const keysOn = (creem: ReturnType<typeof fakeCreem>) =>
  storedFiveOff(creem).applies_to_products.map(
    (id: string) => creem.state.products.find((pr) => pr.id === id)?.external_id ?? id,
  );
const isProductWrite = (c: { path: string; body?: Record<string, unknown> }, key: string) =>
  c.path.startsWith("/v1/products") && c.body?.external_id === key;
const isRemoval = (c: { path: string; method: string; body?: Record<string, unknown> }) =>
  c.path.startsWith("/v1/discounts/") &&
  c.method === "PATCH" &&
  Object.keys(c.body ?? {}).join() === "applies_to_products";
/** Index of the first real write matching `match`, from `from` on. */
const writeAt = (
  creem: ReturnType<typeof fakeCreem>,
  match: (c: ReturnType<typeof creem.writes>[number]) => boolean,
  from = 0,
) => creem.writes().findIndex((c, i) => i >= from && match(c));
const failRealWrites = (
  creem: ReturnType<typeof fakeCreem>,
  match: (c: ReturnType<typeof creem.writes>[number]) => boolean,
) =>
  creem.fail((c) => c.dryRun !== true && c.method !== "GET" && match(c), 422, {
    code: "invalid_request",
    message: "Refused.",
  });

describe("ENG-2405 review: a repeating discount loses its products before their billing period changes", () => {
  it("takes a product off before its period gets longer, and writes the discount although an unrelated update of another product failed", async () => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(12, [A, Y]) });
    expect(storedFiveOff(creem).duration_in_months).toBe(12);
    expect(keysOn(creem)).toEqual([A, Y]);
    failRealWrites(creem, (c) => isProductWrite(c, A));
    const before = creem.writes().length;
    const { plan, report } = await migrate(creem, {
      docs: repeating(12, [A, Y], (d) => {
        billedEvery(d, Y, "year");
        polarProduct(d, A).name = `${polarProduct(d, A).name} 2`;
      }),
      force: true,
    });
    expect(request(plan, ID.discountFixed, "detach_discount_products")).toBeDefined();
    const removal = writeAt(creem, isRemoval, before);
    const yearly = writeAt(creem, (c) => isProductWrite(c, Y), before);
    expect(removal).toBeGreaterThanOrEqual(0);
    expect(removal).toBeLessThan(yearly);
    expect(item({ report: report! }, A, "product").status).toBe("failed");
    expect(item({ report: report! }, Y, "product").status).toBe("done");
    expect(stored(creem, Y).billing_period).toBe("every-year");
    // A keeps its period, so its failed rename can't change the count.
    expect(item({ report: report! }, ID.discountFixed).status).toBe("done");
    expect(storedFiveOff(creem).duration_in_months).toBe(12);
    expect(keysOn(creem)).toEqual([A]);
  });

  it("takes the product off a redeemed discount with --force before its period changes, while the new duration is refused", async () => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(12, [A, Y]) });
    storedFiveOff(creem).redeem_count = 1;
    const before = creem.writes().length;
    const { checked, report } = await migrate(creem, {
      docs: repeating(6, [A, Y], (d) => billedEvery(d, Y, "year")),
      force: true,
    });
    expect(item(checked, ID.discountFixed)).toMatchObject({
      status: "failed",
      error: { code: "discount_redeemed" },
    });
    expect(item({ report: report! }, ID.discountFixed)).toMatchObject({
      status: "failed",
      error: { code: "discount_redeemed" },
    });
    expect(writeAt(creem, isRemoval, before)).toBeLessThan(
      writeAt(creem, (c) => isProductWrite(c, Y), before),
    );
    expect(stored(creem, Y).billing_period).toBe("every-year");
    expect(storedFiveOff(creem).duration_in_months).toBe(12);
    expect(keysOn(creem)).toEqual([A]);
    expect(item({ report: report! }, ID.discountFixed).warnings).toContainEqual({
      code: "discount_products_removed",
      message: expect.stringContaining(Y),
    });
  });

  it("leaves the product off when the discount's update fails after its period changed", async () => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(12, [A, Y, O]) });
    expect(keysOn(creem)).toEqual([A, Y, O]);
    let failing = true;
    failRealWrites(
      creem,
      (c) =>
        failing && c.path.startsWith("/v1/discounts") && c.body?.duration_in_months !== undefined,
    );
    // A leaves Polar's discount and Y becomes yearly: 1 cycle on Y and O.
    const { report } = await migrate(creem, {
      docs: repeating(12, [Y, O], (d) => billedEvery(d, Y, "year")),
      force: true,
    });
    expect(item({ report: report! }, Y, "product").status).toBe("done");
    expect(stored(creem, Y).billing_period).toBe("every-year");
    expect(item({ report: report! }, ID.discountFixed).status).toBe("failed");
    expect(storedFiveOff(creem).duration_in_months).toBe(12);
    expect(keysOn(creem)).toEqual([O]);
    // The next run finishes it: 1 cycle, and Y back on.
    failing = false;
    await migrate(creem, { docs: repeating(12, [Y, O], (d) => billedEvery(d, Y, "year")) });
    expect(storedFiveOff(creem).duration_in_months).toBe(1);
    expect(keysOn(creem)).toEqual([O, Y]);
  });

  it("doesn't change the product's period when Creem refuses to take it off the discount", async () => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(12, [A, Y]) });
    creem.fail(isRemoval, 409, {
      code: "discount_managed_by_stripe",
      message: "The discount has a Stripe coupon.",
    });
    const docs = repeating(12, [A, Y], (d) => billedEvery(d, Y, "year"));
    const { checked, report } = await migrate(creem, { docs });
    expect(report).toBeUndefined();
    expect(item(checked, ID.discountFixed)).toMatchObject({
      status: "failed",
      error: { code: "discount_managed_by_stripe", status: 409 },
    });
    expect(item(checked, Y, "product")).toMatchObject({
      status: "failed",
      error: { code: "dependency_failed", message: expect.stringContaining(ID.discountFixed) },
    });
    const before = creem.writes().length;
    const forced = await migrate(creem, { docs, force: true });
    expect(item({ report: forced.report! }, Y, "product").status).toBe("failed");
    expect(
      creem
        .writes()
        .slice(before)
        .filter((c) => isProductWrite(c, Y)),
    ).toEqual([]);
    expect(stored(creem, Y).billing_period).toBe("every-month");
    expect(keysOn(creem)).toEqual([A, Y]);
    expect(storedFiveOff(creem).duration_in_months).toBe(12);
  });

  it("doesn't change the period of the discount's only product: Creem refuses a discount without products", async () => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(12, [Y]) });
    const before = creem.writes().length;
    const { plan, checked, report } = await migrate(creem, {
      docs: repeating(12, [Y], (d) => billedEvery(d, Y, "year")),
      force: true,
    });
    // No empty removal is planned: the period change is held in the plan.
    expect(plan.requests.filter((r) => r.type === "detach_discount_products")).toEqual([]);
    expect(item(checked, ID.discountFixed).status).toBe("failed");
    expect(item(checked, Y, "product")).toMatchObject({
      status: "failed",
      error: {
        code: "discount_last_product",
        hint: expect.stringContaining(storedFiveOff(creem).id),
      },
    });
    expect(item({ report: report! }, Y, "product").status).toBe("failed");
    expect(creem.writes().slice(before).filter(isRemoval)).toEqual([]);
    expect(stored(creem, Y).billing_period).toBe("every-month");
    expect(storedFiveOff(creem).duration_in_months).toBe(12);
  });

  it("finds the discount unchanged on a re-run, and sends no removal", async () => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(12, [A, Y]) });
    const docs = repeating(12, [A, Y], (d) => billedEvery(d, Y, "year"));
    await migrate(creem, { docs });
    const writes = creem.writes().length;
    const { plan, checked } = await migrate(creem, { docs });
    expect(plan.requests.filter((r) => r.type === "detach_discount_products")).toEqual([]);
    expect(item(checked, ID.discountFixed).action).toBe("unchanged");
    expect(creem.writes()).toHaveLength(writes);
  });

  it("sends no removal when the run takes no product off", async () => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(12, [A, Y]) });
    const { plan, report } = await migrate(creem, { docs: repeating(6, [A, Y]) });
    expect(plan.requests.filter((r) => r.type === "detach_discount_products")).toEqual([]);
    expect(item({ report: report! }, ID.discountFixed).status).toBe("done");
    expect(storedFiveOff(creem).duration_in_months).toBe(6);
  });

  it("reports an unchanged discount as unchanged with --force when a stored product's update that keeps its period is refused", async () => {
    const creem = fakeCreem();
    const docs = repeating(12, [A, Y]);
    await migrate(creem, { docs });
    creem.refuse(A, 422, "invalid_request", "Refused.");
    const renamed = repeating(12, [A, Y], (d) => {
      polarProduct(d, A).name = `${polarProduct(d, A).name} 2`;
    });
    const { checked, report } = await migrate(creem, { docs: renamed, force: true });
    expect(item(checked, A, "product").status).toBe("failed");
    expect(item(checked, ID.discountFixed)).toMatchObject({ action: "unchanged", status: null });
    expect(item({ report: report! }, ID.discountFixed)).toMatchObject({
      action: "unchanged",
      status: null,
    });
  });
});

describe("ENG-2405 review: a period change waits for every stored repeating discount on the product", () => {
  /** FIVEOFF in Polar is repeating for 12 months on A and Y; Creem stores it at 12 cycles. */
  const setUp = async (products = [A, Y]) => {
    const creem = fakeCreem();
    await migrate(creem, { docs: repeating(12, products) });
    expect(storedFiveOff(creem)).toMatchObject({ duration: "repeating", duration_in_months: 12 });
    return creem;
  };
  /** The stored product isn't billed monthly any more, yet the 12-cycle discount still lists it. */
  const loosened = (creem: ReturnType<typeof fakeCreem>, id: string) => {
    const product = creem.state.products.find((p) => p.id === id)!;
    const discount = storedFiveOff(creem);
    return (
      product.billing_period !== "every-month" &&
      discount.duration === "repeating" &&
      discount.duration_in_months === 12 &&
      discount.applies_to_products.includes(id)
    );
  };

  it("S1: takes the product off a stored discount that Polar no longer has before its period changes", async () => {
    const creem = await setUp();
    const yId = stored(creem, Y).id;
    const docs = repeating(12, [A, Y], (d) => billedEvery(d, Y, "year"));
    docs.discounts.items = docs.discounts.items.filter((x) => x.id !== ID.discountFixed);
    const before = creem.writes().length;
    const { plan, report } = await migrate(creem, { docs });
    expect(request(plan, ID.discountFixed, "detach_discount_products")).toBeDefined();
    expect(writeAt(creem, isRemoval, before)).toBeLessThan(
      writeAt(creem, (c) => isProductWrite(c, Y), before),
    );
    expect(stored(creem, Y).billing_period).toBe("every-year");
    expect(keysOn(creem)).toEqual([A]);
    expect(loosened(creem, yId)).toBe(false);
    expect(item({ report: report! }, ID.discountFixed, "discount")).toMatchObject({
      action: "update",
      status: "done",
      warnings: expect.arrayContaining([
        expect.objectContaining({ code: "discount_products_removed" }),
      ]),
    });
  });

  it("S1: takes the product off a stored discount the run skips (used up in Polar)", async () => {
    const creem = await setUp();
    const yId = stored(creem, Y).id;
    const docs = repeating(12, [A, Y], (d) => {
      billedEvery(d, Y, "year");
      const fiveOff = d.discounts.items.find((x) => x.id === ID.discountFixed)!;
      fiveOff.max_redemptions = 1;
      fiveOff.redemptions_count = 1;
    });
    const { checked, report } = await migrate(creem, { docs });
    expect(item(checked, ID.discountFixed).reason).toBeNull();
    expect(item(checked, ID.discountFixed).warnings).toContainEqual(
      expect.objectContaining({ code: "discount_used_up" }),
    );
    expect(item({ report: report! }, Y, "product").status).toBe("done");
    expect(stored(creem, Y).billing_period).toBe("every-year");
    expect(keysOn(creem)).toEqual([A]);
    expect(loosened(creem, yId)).toBe(false);
  });

  it("S3: takes the product off before its period changes when Polar's discount becomes once and its update fails", async () => {
    const creem = await setUp();
    const yId = stored(creem, Y).id;
    failRealWrites(creem, (c) => c.path.startsWith("/v1/discounts") && c.body?.duration === "once");
    const docs = repeating(12, [A, Y], (d) => billedEvery(d, Y, "year"));
    const fiveOff = docs.discounts.items.find((x) => x.id === ID.discountFixed)!;
    fiveOff.duration = "once";
    fiveOff.duration_in_months = null as unknown as number;
    const { report } = await migrate(creem, { docs, force: true });
    expect(item({ report: report! }, ID.discountFixed).status).toBe("failed");
    expect(stored(creem, Y).billing_period).toBe("every-year");
    expect(storedFiveOff(creem).duration_in_months).toBe(12);
    expect(keysOn(creem)).toEqual([A]);
    expect(loosened(creem, yId)).toBe(false);
  });

  it("S4: takes an adopted product off the stored discount before its period changes", async () => {
    const creem = await setUp();
    const y = stored(creem, Y);
    const yId = y.id;
    y.external_id = null;
    failRealWrites(creem, (c) => c.path.startsWith("/v1/discounts") && c.method !== "PATCH");
    const docs = repeating(12, [A, Y], (d) => billedEvery(d, Y, "year"));
    const { plan, report } = await migrate(creem, {
      docs,
      force: true,
      adoption: { [`adopt:${Y}`]: yId },
    });
    const removal = request(plan, ID.discountFixed, "detach_discount_products");
    expect(removal).toMatchObject({ removed: [Y] });
    expect(request(plan, Y, "adopt_product")).toMatchObject({ dependsOn: [ID.discountFixed] });
    expect(item({ report: report! }, Y, "product").status).toBe("done");
    expect(creem.state.products.find((p) => p.id === yId)!.billing_period).toBe("every-year");
    expect(storedFiveOff(creem).applies_to_products).not.toContain(yId);
    expect(loosened(creem, yId)).toBe(false);
  });

  it("S5a: holds the period change of the only product when Polar's discount can't be migrated any more", async () => {
    const creem = await setUp([Y]);
    const yId = stored(creem, Y).id;
    const docs = repeating(12, [Y], (d) => billedEvery(d, Y, "week", 8));
    const { checked } = await migrate(creem, { docs });
    expect(item(checked, ID.discountFixed).reason?.code).toBe("duration_unsupported");
    expect(item(checked, Y, "product")).toMatchObject({
      status: "failed",
      error: { code: "discount_last_product" },
    });
    const forced = await migrate(creem, { docs, force: true });
    expect(item({ report: forced.report! }, Y, "product").status).toBe("failed");
    expect(stored(creem, Y).billing_period).toBe("every-month");
    expect(loosened(creem, yId)).toBe(false);
  });

  it("S5b: a period change to weeks waits for the removal, and Creem refusing it holds the change", async () => {
    const creem = await setUp();
    const yId = stored(creem, Y).id;
    creem.fail(isRemoval, 409, {
      code: "discount_managed_by_stripe",
      message: "The discount has a Stripe coupon.",
    });
    const docs = repeating(12, [A, Y], (d) => billedEvery(d, Y, "week", 8));
    const { plan, checked, report } = await migrate(creem, { docs, force: true });
    expect(request(plan, Y, "upsert_product")).toMatchObject({ dependsOn: [ID.discountFixed] });
    expect(item(checked, Y, "product").error).toMatchObject({
      code: "dependency_failed",
      message: expect.stringContaining("its billing period changes"),
    });
    expect(item({ report: report! }, Y, "product").status).toBe("failed");
    expect(stored(creem, Y).billing_period).toBe("every-month");
    expect(keysOn(creem)).toEqual([A, Y]);
    expect(loosened(creem, yId)).toBe(false);
  });

  it("keeps the plan's own removal when the period change holds the discount's last product, also with --force", async () => {
    const creem = await setUp();
    const yId = stored(creem, Y).id;
    // Creem refuses the discount's new terms: it has been redeemed.
    creem.fail(
      (c) => c.path.startsWith("/v1/discounts") && c.method !== "GET" && !isRemoval(c),
      409,
      { code: "discount_redeemed", message: "The discount has been redeemed." },
    );
    // Polar: 6 months on Y only, and Y is billed yearly now.
    const docs = repeating(6, [Y], (d) => billedEvery(d, Y, "year"));
    const { plan, checked, report } = await migrate(creem, { docs, force: true });
    expect(request(plan, ID.discountFixed, "detach_discount_products")).toMatchObject({
      removed: [A],
    });
    expect(item(checked, Y, "product")).toMatchObject({
      status: "failed",
      error: { code: "discount_last_product" },
    });
    expect(item({ report: report! }, ID.discountFixed).status).toBe("failed");
    // A is off the discount Polar no longer puts it on; Y keeps its period and the discount.
    expect(keysOn(creem)).toEqual([Y]);
    expect(stored(creem, Y).billing_period).toBe("every-month");
    expect(loosened(creem, yId)).toBe(false);
  });

  it("doesn't write the period change when the removal from an unkeyed discount whose id is another discount's key fails", async () => {
    const creem = await setUp();
    const yId = stored(creem, Y).id;
    // An unkeyed discount whose Creem id is the key of the stored FIVEOFF.
    creem.state.discounts.push({
      ...structuredClone(storedFiveOff(creem)),
      id: ID.discountFixed,
      external_id: null,
      code: "OTHER25",
      name: "Other",
    });
    const other = () => creem.state.discounts.find((d) => d.id === ID.discountFixed)!;
    failRealWrites(creem, (c) => isRemoval(c) && c.path === `/v1/discounts/${ID.discountFixed}`);
    const docs = repeating(12, [A, Y], (d) => billedEvery(d, Y, "year"));
    const { report } = await migrate(creem, { docs, force: true });
    // The first removal went through; the second didn't, so Y's period isn't written.
    expect(storedFiveOff(creem).applies_to_products).not.toContain(yId);
    expect(other().applies_to_products).toContain(yId);
    expect(item({ report: report! }, Y, "product")).toMatchObject({
      status: "failed",
      error: {
        code: "dependency_failed",
        message: expect.stringContaining("its billing period changes"),
      },
    });
    expect(stored(creem, Y).billing_period).toBe("every-month");
  });

  it("needs no removal for a period change on a product without a stored repeating discount", async () => {
    const creem = await setUp([A]);
    const docs = repeating(12, [A], (d) => billedEvery(d, Y, "year"));
    const { plan, report } = await migrate(creem, { docs });
    expect(plan.requests.filter((r) => r.type === "detach_discount_products")).toEqual([]);
    expect(request(plan, Y, "upsert_product")).not.toHaveProperty("dependsOn");
    expect(item({ report: report! }, Y, "product").status).toBe("done");
    expect(stored(creem, Y).billing_period).toBe("every-year");
  });

  it("sends no removal on an unchanged re-run after a period change", async () => {
    const creem = await setUp();
    const docs = repeating(12, [A, Y], (d) => billedEvery(d, Y, "year"));
    docs.discounts.items = docs.discounts.items.filter((x) => x.id !== ID.discountFixed);
    await migrate(creem, { docs });
    const writes = creem.writes().length;
    const { plan, checked } = await migrate(creem, { docs });
    expect(plan.requests.filter((r) => r.type === "detach_discount_products")).toEqual([]);
    expect(checked.report.items.filter((i) => i.status === "failed")).toEqual([]);
    expect(creem.writes()).toHaveLength(writes);
  });
});

describe("ENG-2405 review: the discount's own update moves it off its held last product", () => {
  it("holds the period change, says to run once with --force, and the run after it writes the period (R2)", async () => {
    const creem = fakeCreem();
    // Run 1: FIVEOFF lasts 3 months on Y only, billed monthly; A isn't in Polar yet.
    await migrate(creem, {
      docs: repeating(3, [Y], (d) => {
        d.products.items = d.products.items.filter((p) => p.id !== A);
      }),
    });
    expect(keysOn(creem)).toEqual([Y]);
    expect(storedFiveOff(creem).duration_in_months).toBe(3);
    // Run 2: Y is billed yearly, and the monthly A is new on the discount: the
    // tie keeps the monthly A, so the discount's update leaves Y out.
    const docs = repeating(3, [Y, A], (d) => billedEvery(d, Y, "year"));
    const held = await migrate(creem, { docs });
    expect(held.report).toBeUndefined();
    expect(item(held.checked, Y, "product")).toMatchObject({
      status: "failed",
      error: {
        code: "discount_last_product",
        hint: expect.stringMatching(/once with `--force`.*then run it again/i),
      },
    });
    expect(item(held.checked, ID.discountFixed).status).toBe("pending");
    // Once with --force: the discount moves to A, and Y keeps its period.
    const forced = await migrate(creem, { docs, force: true });
    expect(item({ report: forced.report! }, ID.discountFixed).status).toBe("done");
    expect(keysOn(creem)).toEqual([A]);
    expect(storedFiveOff(creem).duration_in_months).toBe(3);
    expect(stored(creem, Y).billing_period).toBe("every-month");
    // The run after it writes Y's new period without --force.
    const last = await migrate(creem, { docs });
    expect(last.checked.report.items.filter((i) => i.status === "failed")).toEqual([]);
    expect(item({ report: last.report! }, Y, "product").status).toBe("done");
    expect(stored(creem, Y).billing_period).toBe("every-year");
    expect(keysOn(creem)).toEqual([A]);
  });
});

describe("Polar fixed discounts match product currency", () => {
  const onlyCurrency = (docs: ReturnType<typeof polarDocs>, id: string, currency: string) => {
    const product = polarProduct(docs, id);
    const matching = product.prices.filter(
      (p: { price_currency: string }) => p.price_currency.toLowerCase() === currency.toLowerCase(),
    );
    if (matching.length) product.prices = matching;
    else
      for (const price of product.prices)
        (price as { price_currency: string }).price_currency = currency;
  };
  const planWith = async (
    docs: ReturnType<typeof polarDocs>,
    catalog = emptyCatalog,
  ): Promise<MigrationPlan> => fromPolar((await polarObjects(docs)).objects, catalog, { now: NOW });
  const discountBody = (p: MigrationPlan, key: string = ID.discountFixed) => {
    const r = request(p, key, "upsert_discount");
    return r?.type === "upsert_discount" ? r.request.createDiscountRequestEntity : undefined;
  };

  it("filters an unrestricted fixed discount to same-currency products while a percentage discount keeps all", async () => {
    const docs = docsWith((d) => {
      onlyCurrency(d, ID.productEur, "eur");
    });
    const p = await planWith(docs);
    expect(productBody(p, ID.productEur)?.currency).toBe("EUR");

    const fixed = discountBody(p, ID.discountFixed);
    expect(fixed?.appliesToProductExternalIds).not.toContain(ID.productEur);
    expect(fixed?.appliesToProductExternalIds).toContain(ID.productLicense);
    expect(item(p, ID.discountFixed).warnings).toContainEqual({
      code: "applies_to_migrated_products",
      message: expect.stringContaining("14 migrated products"),
    });
    expect(item(p, ID.discountFixed).warnings).toContainEqual({
      code: "discount_currency_mismatch",
      message: expect.stringContaining(ID.productEur),
    });

    const pct = discountBody(p, ID.discountPercentage);
    expect(pct?.appliesToProductExternalIds).toContain(ID.productEur);
    expect(item(p, ID.discountPercentage).warnings).toContainEqual({
      code: "applies_to_migrated_products",
      message: expect.stringContaining("15 migrated products"),
    });
    expect(item(p, ID.discountPercentage).warnings.map((w) => w.code)).not.toContain(
      "discount_currency_mismatch",
    );

    const creem = fakeCreem();
    const first = await migrate(creem, { docs });
    expect(first.report!.summary.failed).toBe(0);
    const writes = creem.writes().length;
    const second = await migrate(creem, { docs });
    expect(item(second.checked, ID.discountFixed).action).toBe("unchanged");
    expect(creem.writes()).toHaveLength(writes);
  });

  it("skips a fixed discount with no warnings when every migrated product is in another currency", async () => {
    const unrestricted = docsWith((d) => {
      d.discounts.items.find((x) => x.id === ID.discountFixed)!.currency = "eur";
    });
    const p1 = await planWith(unrestricted);
    expect(request(p1, ID.discountFixed, "upsert_discount")).toBeUndefined();
    expect(item(p1, ID.discountFixed)).toMatchObject({
      action: "skip",
      reason: {
        code: "discount_currency_mismatch",
        message: expect.stringContaining("EUR"),
      },
      warnings: [],
    });
    expect(item(p1, ID.discountFixed).reason?.message).toContain(ID.productLicense);

    const restricted = docsWith((d) => {
      onlyCurrency(d, ID.productEur, "eur");
      const fiveOff = d.discounts.items.find((x) => x.id === ID.discountFixed)!;
      fiveOff.products = [polarProduct(d, ID.productEur), polarProduct(d, ID.productPoundOnly)];
    });
    const p2 = await planWith(restricted);
    expect(request(p2, ID.discountFixed, "upsert_discount")).toBeUndefined();
    expect(item(p2, ID.discountFixed)).toMatchObject({
      action: "skip",
      reason: {
        code: "discount_currency_mismatch",
        message: expect.stringContaining(ID.productEur),
      },
      warnings: [],
    });

    const missingCurrency = docsWith((d) => {
      delete d.discounts.items.find((x) => x.id === ID.discountFixed)!.currency;
    });
    const p3 = await planWith(missingCurrency);
    expect(request(p3, ID.discountFixed, "upsert_discount")).toBeUndefined();
    expect(item(p3, ID.discountFixed)).toMatchObject({
      action: "skip",
      reason: { code: "currency_unsupported" },
      warnings: [],
    });
  });

  it("filters fixed-discount currency before computing repeating billing cycles", async () => {
    const docs = docsWith((d) => {
      onlyCurrency(d, ID.productCredits, "eur");
      onlyCurrency(d, ID.productPwywRecurring, "eur");
      const fiveOff = d.discounts.items.find((x) => x.id === ID.discountFixed)!;
      fiveOff.duration_in_months = 12;
      fiveOff.products = [
        polarProduct(d, ID.productYearly),
        polarProduct(d, ID.productCredits),
        polarProduct(d, ID.productPwywRecurring),
      ];
    });
    const p = await planWith(docs);
    expect(discountBody(p)).toMatchObject({
      durationInMonths: 1,
      appliesToProductExternalIds: [ID.productYearly],
    });
    const warnings = item(p, ID.discountFixed).warnings;
    expect(warnings.map((w) => w.code)).toEqual(["discount_currency_mismatch"]);
    expect(warnings[0].message).toContain(ID.productCredits);
    expect(warnings[0].message).toContain(ID.productPwywRecurring);

    const weeklyUsdAndMonthlyEur = docsWith((d) => {
      billedEvery(d, ID.productCredits, "week");
      onlyCurrency(d, ID.productPwywRecurring, "eur");
      const fiveOff = d.discounts.items.find((x) => x.id === ID.discountFixed)!;
      fiveOff.duration_in_months = 3;
      fiveOff.products = [
        polarProduct(d, ID.productCredits),
        polarProduct(d, ID.productPwywRecurring),
      ];
    });
    const pSkip = await planWith(weeklyUsdAndMonthlyEur);
    expect(request(pSkip, ID.discountFixed, "upsert_discount")).toBeUndefined();
    expect(item(pSkip, ID.discountFixed)).toMatchObject({
      action: "skip",
      reason: { code: "duration_unsupported" },
      warnings: [],
    });
  });

  it("keeps only same-currency prices of a legacy product on a fixed discount", async () => {
    const eurLegacyPriceId = "00000000-0000-4000-8000-00000000c099";
    const docs = docsWith((d) => {
      const legacy = polarProduct(d, ID.productLegacy);
      legacy.prices.push({
        ...structuredClone(legacy.prices[1]),
        id: eurLegacyPriceId,
        price_currency: "eur",
      });
      const fiveOff = d.discounts.items.find((x) => x.id === ID.discountFixed)!;
      fiveOff.duration = "once";
      fiveOff.duration_in_months = null;
      fiveOff.products = [legacy];
    });
    const p = await planWith(docs);
    expect(discountBody(p)?.appliesToProductExternalIds).toEqual([
      ID.priceLegacyYearly,
      ID.priceLegacyMonthly,
    ]);
    expect(item(p, ID.discountFixed).warnings).toEqual([
      {
        code: "discount_currency_mismatch",
        message: expect.stringContaining(eurLegacyPriceId),
      },
    ]);
  });

  it("omits stored other-currency products from the mismatch warning and falls back to offer currency when a product's meter failed", async () => {
    const docsTwoEur = docsWith((d) => {
      onlyCurrency(d, ID.productEur, "eur");
      onlyCurrency(d, ID.productCredits, "eur");
      const fiveOff = d.discounts.items.find((x) => x.id === ID.discountFixed)!;
      fiveOff.duration = "once";
      fiveOff.duration_in_months = null;
      fiveOff.products = [
        polarProduct(d, ID.productLicense),
        polarProduct(d, ID.productEur),
        polarProduct(d, ID.productCredits),
      ];
    });
    const creemWithOneEur = fakeCreem({
      products: [
        productJson("prod_usd", { external_id: ID.productLicense, currency: "USD" }),
        productJson("prod_eur1", { external_id: ID.productEur, currency: "EUR" }),
      ],
      discounts: [
        {
          id: "disc_fixed",
          object: "discount",
          mode: "test",
          status: "active",
          name: "$5 off",
          code: "FIVEOFF",
          type: "fixed",
          amount: 500,
          currency: "USD",
          duration: "once",
          applies_to_products: ["prod_usd", "prod_eur1"],
          redeem_count: 0,
          external_id: ID.discountFixed,
        },
      ],
    });
    const catalogOneEur = await readCreemCatalog(creemWithOneEur.client, { meters: true });
    const pPartial = await planWith(docsTwoEur, catalogOneEur);
    const mismatchPartial = item(pPartial, ID.discountFixed).warnings.find(
      (w) => w.code === "discount_currency_mismatch",
    );
    expect(mismatchPartial).toBeDefined();
    expect(mismatchPartial?.message).toContain(ID.productCredits);
    expect(mismatchPartial?.message).not.toContain(ID.productEur);

    const docsOnlyStoredEur = docsWith((d) => {
      onlyCurrency(d, ID.productEur, "eur");
      const fiveOff = d.discounts.items.find((x) => x.id === ID.discountFixed)!;
      fiveOff.duration = "once";
      fiveOff.duration_in_months = null;
      fiveOff.products = [polarProduct(d, ID.productLicense), polarProduct(d, ID.productEur)];
    });
    const pNone = await planWith(docsOnlyStoredEur, catalogOneEur);
    expect(item(pNone, ID.discountFixed).warnings.map((w) => w.code)).not.toContain(
      "discount_currency_mismatch",
    );

    // A product whose stored meter failed isn't in `planned`, so currencyOf must fall back to offerOf.
    const creemFailedMeter = fakeCreem();
    await migrate(creemFailedMeter);
    const docsChangedMeter = docsWith((d) => {
      polarMeter(d, ID.meterApiCalls).filter.clauses[0].value = "api.request";
    });
    const { plan: pMeter } = await migrate(creemFailedMeter, { docs: docsChangedMeter });
    expect(item(pMeter, ID.productUsage).status).toBe("failed");
    expect(item(pMeter, ID.discountFixed).warnings.map((w) => w.code)).not.toContain(
      "discount_currency_mismatch",
    );
  });
});
