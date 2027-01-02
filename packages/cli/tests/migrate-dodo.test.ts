import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { harness } from "./helpers";
import { fakeCreem } from "./migrate-fixtures";
import {
  DODO_BUSINESS_ID,
  DODO_KEY,
  FILE_HOST,
  dodoDocs,
  dodoFetch,
  fileBytes,
  type DodoDocs,
} from "./migrate-dodo-fixtures";
import { readCreemCatalog } from "../src/lib/migration/catalog";
import { checkMigration, executeMigration } from "../src/lib/migration/writer";
import { DodoClient, fetchDodoCatalog } from "../src/lib/migration/dodo/source";
import { dodoKey, fromDodo } from "../src/lib/migration/dodo/map";
import type { MigrationPlan, MigrationRequest } from "../src/lib/migration/plan";

const NOW = new Date("2026-12-21T12:00:00.000Z");
const GOLDEN = join(__dirname, "fixtures", "dodo", "golden");
const emptyCatalog = { products: [], productGroups: [], discounts: [], meters: [] };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const P = {
  templates: "pdt_0NYonetimeTemplates",
  euro: "pdt_0NYeuroPack",
  pwyw: "pdt_0NYpwywZine",
  guide: "pdt_0NYebookGuide",
  desktop: "pdt_0NYlegacyLicense",
  monthly: "pdt_0NYproMonthly",
  quarterly: "pdt_0NYproQuarterly",
  yearly: "pdt_0NYproYearly",
  weekly: "pdt_0NYweeklyBox",
  fourYears: "pdt_0NYeveryFourYears",
  paidTrial: "pdt_0NYpaidTrial",
  cheapTrial: "pdt_0NYcheapTrial",
  fixedTerm: "pdt_0NYfixedTerm",
  usage: "pdt_0NYapiUsage",
  usageOnly: "pdt_0NYusageOnly",
  rupee: "pdt_0NYrupeeCourse",
  cohort: "pdt_0NYedtechCourse",
  archived: "pdt_0NYoldPlan",
};

async function dodoObjects(
  docs: DodoDocs = dodoDocs(),
  options: { pageSize?: number; includeArchived?: boolean } = {},
) {
  const dodo = dodoFetch(docs, { pageSize: options.pageSize });
  const client = new DodoClient(DODO_KEY, { mode: "test", fetch: dodo.fetcher, delayMs: 0 });
  const downloadDir = mkdtempSync(join(tmpdir(), "creem-dodo-test-"));
  const read = await fetchDodoCatalog(client, {
    downloadDir,
    includeArchived: options.includeArchived,
  });
  return { ...read, dodo, downloadDir };
}
async function plan(
  catalog = emptyCatalog,
  options: Parameters<typeof fromDodo>[2] & { docs?: DodoDocs } = {},
) {
  const { objects, downloadDir } = await dodoObjects(options.docs, {
    includeArchived: options.includeArchived,
  });
  rmSync(downloadDir, { recursive: true, force: true });
  return fromDodo(objects, catalog, { now: NOW, ...options });
}
const item = (p: Pick<MigrationPlan, "report">, id: string, kind?: string) =>
  p.report.items.find((i) => i.source.id === id && (!kind || i.kind === kind))!;
const request = (p: MigrationPlan, key: string, type?: MigrationRequest["type"]) =>
  p.requests.find((r) => r.key === key && (!type || r.type === type))!;
const productBody = (p: MigrationPlan, id: string) => {
  const r = request(p, dodoKey(id), "upsert_product");
  return r?.type === "upsert_product" ? r.request.createProductRequestEntity : undefined;
};
const discountBody = (p: MigrationPlan, id: string) => {
  const r = request(p, dodoKey(id), "upsert_discount");
  return r?.type === "upsert_discount" ? r.request.createDiscountRequestEntity : undefined;
};
const codes = (p: MigrationPlan, id: string) => item(p, id).warnings.map((w) => w.code);

function docsWith(change: (docs: DodoDocs) => void) {
  const docs = dodoDocs();
  change(docs);
  return docs;
}

async function migrate(
  creem: ReturnType<typeof fakeCreem>,
  options: { includeArchived?: boolean; docs?: DodoDocs } = {},
) {
  const { objects, dodo, downloadDir } = await dodoObjects(options.docs, {
    includeArchived: options.includeArchived,
  });
  const catalog = await readCreemCatalog(creem.client, { meters: true });
  const planned = fromDodo(objects, catalog, {
    now: NOW,
    includeArchived: options.includeArchived,
  });
  const checked = await checkMigration(creem.client, planned);
  const report = await executeMigration(creem.client, checked, {
    files: objects.fileDigests,
    fetch: dodo.fetcher,
    delayMs: 0,
  });
  rmSync(downloadDir, { recursive: true, force: true });
  return { plan: planned, checked, report, dodo };
}

describe("dodoKey", () => {
  it("keeps a Dodo Payments id and encodes any other byte reversibly", () => {
    expect(dodoKey("pdt_R8AWMPiV8RyJElcCKvAID")).toBe("pdt_R8AWMPiV8RyJElcCKvAID");
    expect(dodoKey("a.b c/é")).toBe("a.2Eb.20c.2F.C3.A9");
    expect(dodoKey("a.b c/é")).toMatch(/^[A-Za-z0-9_.:-]{1,255}$/);
  });
});

describe("Dodo Payments source", () => {
  it("reads the catalog with GETs to the API host only, and never customers or payments", async () => {
    const { objects, failures, dodo } = await dodoObjects();
    expect(failures).toEqual([]);
    expect(objects.business.business_id).toBe(DODO_BUSINESS_ID);
    expect(objects.products).toHaveLength(17);
    expect(objects.meters.map((m) => m.id)).toEqual(["mtr_0NYapiRequests"]);
    expect(objects.discounts).toHaveLength(9);
    expect(objects.collections.map((c) => c.id)).toEqual(["pdc_0NYplans"]);
    for (const r of dodo.requests) {
      expect(r.method).toBe("GET");
      const host = new URL(r.url).hostname;
      if (host === FILE_HOST) expect(r.authorization).toBeNull();
      else {
        expect(host).toBe("test.dodopayments.com");
        expect(r.authorization).toBe(`Bearer ${DODO_KEY}`);
      }
    }
    const paths = dodo.requests.map((r) => new URL(r.url).pathname);
    expect(paths).toEqual(
      expect.arrayContaining([
        "/me",
        "/products",
        `/products/${P.templates}`,
        "/meters/mtr_0NYapiRequests",
        "/discounts",
        "/product-collections",
      ]),
    );
    // Without --include-archived, the archived list is never asked for.
    expect(dodo.requests.some((r) => r.url.includes("archived=true"))).toBe(false);
  });

  it("reads every page of a list, from page 0 until an empty page", async () => {
    const { objects, dodo } = await dodoObjects(dodoDocs(), { pageSize: 4 });
    expect(objects.products).toHaveLength(17);
    expect(new Set(objects.products.map((p) => p.product_id)).size).toBe(17);
    const pages = dodo.requests
      .filter((r) => new URL(r.url).pathname === "/products")
      .map((r) => new URL(r.url).searchParams.get("page_number"));
    expect(pages).toEqual(["0", "1", "2", "3", "4", "5"]);
    expect(objects.discounts).toHaveLength(9);
  });

  it("downloads each file once from its presigned URL and keeps no URL", async () => {
    const { objects, dodo } = await dodoObjects();
    expect(Object.keys(objects.fileDigests).sort()).toEqual([
      "dgf_0NYguidePdf",
      "dgf_0NYlegacyZip",
    ]);
    const downloads = dodo.requests.filter((r) => new URL(r.url).hostname === FILE_HOST);
    expect(downloads).toHaveLength(2);
    expect(JSON.stringify(objects)).not.toContain("X-Amz-Signature");
    expect(objects.fileDigests.dgf_0NYguidePdf.size).toBe(fileBytes("dgf_0NYguidePdf").length);
  });

  it("reports a list it couldn't read as a fetch failure, without the key", async () => {
    const dodo = dodoFetch();
    dodo.fail("/discounts");
    const client = new DodoClient(DODO_KEY, { mode: "test", fetch: dodo.fetcher, delayMs: 0 });
    const downloadDir = mkdtempSync(join(tmpdir(), "creem-dodo-test-"));
    const { failures } = await fetchDodoCatalog(client, { downloadDir });
    rmSync(downloadDir, { recursive: true, force: true });
    expect(failures).toEqual([{ kind: "discounts", message: expect.stringContaining("500") }]);
    expect(JSON.stringify(failures)).not.toContain(DODO_KEY);
  });

  it("uses live.dodopayments.com in live mode", async () => {
    const dodo = dodoFetch(dodoDocs(), { host: "live.dodopayments.com" });
    const client = new DodoClient(DODO_KEY, { fetch: dodo.fetcher, delayMs: 0 });
    await client.business();
    expect(new URL(dodo.requests[0].url).hostname).toBe("live.dodopayments.com");
  });
});

describe("fromDodo against an empty CREEM store", () => {
  it("matches the golden requests and report", async () => {
    const p = await plan();
    await expect(JSON.stringify(p.requests, null, 2) + "\n").toMatchFileSnapshot(
      join(GOLDEN, "empty-store.requests.json"),
    );
    await expect(JSON.stringify(p.report, null, 2) + "\n").toMatchFileSnapshot(
      join(GOLDEN, "empty-store.report.json"),
    );
  });

  it("maps a one-time product, and a license-key entitlement with its limit and expiry", async () => {
    const p = await plan();
    expect(productBody(p, P.templates)).toMatchObject({
      externalId: P.templates,
      name: "Notion Templates",
      price: 2900,
      currency: "USD",
      billingType: "onetime",
      taxCategory: "digital-goods-service",
      features: [
        {
          type: "licenseKey",
          externalId: "ent_0NYlicenseTemplates",
          licenseKey: { activationLimit: 3, expiry: { interval: "year", intervalCount: 1 } },
        },
      ],
    });
  });

  it("maps the deprecated license-key fields when no entitlement has them", async () => {
    const p = await plan();
    expect(productBody(p, P.desktop)?.features).toEqual([
      expect.objectContaining({
        type: "licenseKey",
        externalId: `${P.desktop}:license_key`,
        licenseKey: { activationLimit: 2, expiry: { interval: "day", intervalCount: 14 } },
      }),
    ]);
    expect(codes(p, P.desktop)).toContain("license_key_message_not_migrated");
  });

  it("maps pay what you want with the price as minimum and the suggested price", async () => {
    const p = await plan();
    expect(productBody(p, P.pwyw)).toMatchObject({
      price: 500,
      payWhatYouWant: true,
      suggestedPrice: 1000,
      taxCategory: "ebooks",
    });
  });

  it("maps monthly, quarterly and yearly subscriptions, and a weekly one as a custom period", async () => {
    const p = await plan();
    expect(productBody(p, P.monthly)).toMatchObject({
      billingType: "recurring",
      billingPeriod: "every-month",
      trialPeriodDays: 14,
      taxMode: "exclusive",
    });
    expect(productBody(p, P.quarterly)).toMatchObject({ billingPeriod: "every-three-months" });
    // 12.5% off 19000 at checkout in Dodo Payments: CREEM gets the discounted price.
    expect(productBody(p, P.yearly)).toMatchObject({
      price: 16625,
      billingPeriod: "every-year",
      taxMode: "inclusive",
    });
    expect(codes(p, P.yearly)).toContain("price_discount_applied");
    expect(productBody(p, P.weekly)).toMatchObject({
      billingPeriod: "custom",
      recurringInterval: "week",
      recurringIntervalCount: 1,
    });
  });

  it("rounds a discounted price to the cent and skips one that falls below the minimum", async () => {
    const docs = docsWith((d) => {
      d.products.find((x) => x.product_id === P.templates).price.discount_bps = 333;
      d.products.find((x) => x.product_id === P.weekly).price.discount_bps = 8500;
    });
    const p = await plan(emptyCatalog, { docs });
    // 2900 × 96.67% = 2803.43
    expect(productBody(p, P.templates)?.price).toBe(2803);
    // 500 × 15% = 75, below CREEM's minimum of 100
    expect(item(p, P.weekly).reason?.code).toBe("price_below_minimum");
  });

  it("skips a subscription that ends before 20 years, counting months for months and years", async () => {
    const p = await plan();
    expect(item(p, P.fixedTerm)).toMatchObject({
      action: "skip",
      reason: { code: "subscription_length_unsupported" },
    });
    // "240 Month" is the open-ended default, though 30-day months make it under 20 × 365 days.
    expect(item(p, P.cheapTrial).action).toBe("create");
    const docs = docsWith((d) => {
      const price = d.products.find((x) => x.product_id === P.monthly).price;
      price.subscription_period_count = 239;
      price.subscription_period_interval = "Month";
    });
    expect(item(await plan(emptyCatalog, { docs }), P.monthly).reason?.code).toBe(
      "subscription_length_unsupported",
    );
  });

  it("skips a billing period CREEM can't express", async () => {
    const p = await plan();
    expect(item(p, P.fourYears)).toMatchObject({
      action: "skip",
      reason: { code: "billing_interval_unsupported" },
    });
  });

  it("maps a paid trial to a trial price, and drops a trial CREEM can't price with a warning", async () => {
    const p = await plan();
    expect(productBody(p, P.paidTrial)).toMatchObject({ trialPeriodDays: 7, trialPrice: 100 });
    const cheap = productBody(p, P.cheapTrial)!;
    expect(cheap.trialPeriodDays).toBeUndefined();
    expect(cheap.trialPrice).toBeUndefined();
    expect(codes(p, P.cheapTrial)).toContain("paid_trial_unsupported");
  });

  it("maps a usage-based price to a postpaid usage price on the migrated meter", async () => {
    const p = await plan();
    expect(request(p, "mtr_0NYapiRequests", "upsert_meter")).toMatchObject({
      request: {
        createMeterApiRequestDto: {
          externalId: "mtr_0NYapiRequests",
          name: "API requests",
          eventName: "api.request",
          aggregation: "sum",
          aggregationProperty: "count",
          unitLabel: "requests",
          filter: {
            conjunction: "and",
            clauses: [
              { property: "region", operator: "equals", value: "eu" },
              { property: "status", operator: "lt", value: 500 },
            ],
          },
        },
      },
    });
    expect(productBody(p, P.usage)).toMatchObject({
      price: 1000,
      billingPeriod: "every-month",
      usagePrices: [
        {
          meterExternalId: "mtr_0NYapiRequests",
          unitPrice: 0.5,
          freeAllowance: 1000,
          settlementMode: "postpaid",
        },
      ],
    });
    expect(item(p, P.usageOnly).reason?.code).toBe("usage_price_without_base_price");
  });

  it("maps a filter joined with `or`", async () => {
    const docs = docsWith((d) => {
      d.meters[0].filter.conjunction = "or";
    });
    const p = await plan(emptyCatalog, { docs });
    expect(request(p, "mtr_0NYapiRequests", "upsert_meter")).toMatchObject({
      request: { createMeterApiRequestDto: { filter: { conjunction: "or" } } },
    });
    expect(item(p, P.usage).action).toBe("create");
  });

  it("skips a usage-based product whose meter isn't migrated", async () => {
    const docs = docsWith((d) => {
      d.meters[0].aggregation = { type: "last", key: "count" };
    });
    const p = await plan(emptyCatalog, { docs });
    expect(item(p, "mtr_0NYapiRequests").reason?.code).toBe("meter_aggregation_unsupported");
    expect(item(p, P.usage).reason?.code).toBe("meter_not_migrated");
  });

  it("maps digital files to a file feature, and warns about the external URL and instructions", async () => {
    const p = await plan();
    const features = productBody(p, P.guide)!.features!;
    expect(features).toEqual([
      expect.objectContaining({
        type: "file",
        externalId: "ent_0NYfilesGuide",
        file: { files: [{ id: expect.stringContaining("dgf_0NYguidePdf") }] },
      }),
      expect.objectContaining({
        type: "file",
        externalId: `${P.guide}:files`,
        file: { files: [{ id: expect.stringContaining("dgf_0NYlegacyZip") }] },
      }),
    ]);
    expect(codes(p, P.guide).filter((c) => c === "delivery_details_not_migrated")).toHaveLength(1);
    expect(item(p, "dgf_0NYguidePdf", "file")).toMatchObject({ action: "create" });
    expect(p.requests.filter((r) => r.type === "upload_file")).toHaveLength(2);
    expect(JSON.stringify(p)).not.toContain("X-Amz-Signature");
  });

  it("skips an unsupported currency and warns about what a product can't carry", async () => {
    const p = await plan();
    expect(item(p, P.rupee).reason?.code).toBe("currency_unsupported");
    expect(codes(p, P.cohort)).toEqual(
      expect.arrayContaining([
        "tax_category_changed",
        "purchasing_power_parity_not_migrated",
        "image_not_migrated",
        "localized_prices_not_migrated",
        "addons_not_migrated",
        "receipt_note_not_migrated",
        "entitlement_unsupported",
      ]),
    );
    expect(productBody(p, P.cohort)?.taxCategory).toBe("digital-goods-service");
  });

  it("leaves archived products out, or writes them archived with --include-archived", async () => {
    const without = await plan();
    expect(without.report.items.some((i) => i.source.id === P.archived)).toBe(false);
    const withFlag = await plan(emptyCatalog, { includeArchived: true });
    expect(productBody(withFlag, P.archived)).toMatchObject({ status: "archived" });
  });

  it("groups a collection's recurring products, shortest period first", async () => {
    const p = await plan();
    expect(request(p, "pdc_0NYplans", "upsert_product_group")).toMatchObject({
      request: {
        createProductGroupRequestEntity: {
          externalId: "pdc_0NYplans",
          name: "Pro plans",
          products: [
            { externalId: P.monthly },
            { externalId: P.quarterly },
            { externalId: P.yearly },
          ],
        },
      },
    });
  });

  it("maps a percentage discount in basis points, its remaining uses, expiry and cycles", async () => {
    const p = await plan();
    const body = discountBody(p, "dsc_0NYlaunch")!;
    expect(body).toMatchObject({
      code: "LAUNCH125",
      name: "Launch 12.5%",
      type: "percentage",
      percentage: 12.5,
      duration: "repeating",
      durationInMonths: 3,
      maxRedemptions: 90,
      expiryDate: new Date("2027-06-30T23:59:59Z"),
    });
    // No restriction: every migrated product, with a warning.
    expect(body.appliesToProductExternalIds).toContain(P.templates);
    expect(codes(p, "dsc_0NYlaunch")).toContain("applies_to_migrated_products");
  });

  it("keeps a flat discount on the migrated products in the currency of its deduction", async () => {
    const p = await plan();
    // USD and EUR cover one product each: the default row, USD, wins; the EUR product is left out.
    expect(discountBody(p, "dsc_0NYflatFive")).toMatchObject({
      type: "fixed",
      amount: 500,
      currency: "USD",
      duration: "forever",
      appliesToProductExternalIds: [P.templates],
    });
    expect(codes(p, "dsc_0NYflatFive")).toEqual(
      expect.arrayContaining([
        "discount_currency_mismatch",
        "discount_addons_not_migrated",
        "discount_products_partially_migrated",
      ]),
    );
    expect(
      item(p, "dsc_0NYflatFive").warnings.find((w) => w.code === "discount_currency_mismatch")
        ?.message,
    ).toContain(P.euro);
  });

  it("picks the flat discount's row that covers the most products, and skips one that covers none", async () => {
    const onlyEuro = docsWith((d) => {
      d.discounts[1].restricted_to = [P.euro];
    });
    // The default row is USD, but the code's only product is in EUR.
    expect(
      discountBody(await plan(emptyCatalog, { docs: onlyEuro }), "dsc_0NYflatFive"),
    ).toMatchObject({
      amount: 450,
      currency: "EUR",
      appliesToProductExternalIds: [P.euro],
    });
    const usdOnly = docsWith((d) => {
      d.discounts[1].restricted_to = [P.euro];
      d.discounts[1].currency_options = [
        { currency: "USD", is_default: true, minimum_subtotal: 0, max_amount_possible: 500 },
      ];
    });
    expect(item(await plan(emptyCatalog, { docs: usdOnly }), "dsc_0NYflatFive").reason?.code).toBe(
      "discount_currency_mismatch",
    );
  });

  it("skips discounts CREEM can't honour as they are", async () => {
    const p = await plan();
    expect(item(p, "dsc_0NYrupeeOnly").reason?.code).toBe("discount_products_not_migrated");
    expect(item(p, "dsc_0NYsummer").reason?.code).toBe("start_date_unsupported");
    expect(item(p, "dsc_0NYvip").reason?.code).toBe("eligibility_unsupported");
    expect(item(p, "dsc_0NYlongCode").reason?.code).toBe("discount_code_too_long");
    expect(item(p, "dsc_0NYnewcomers").reason?.code).toBe("restrictions_unsupported");
  });

  it.each([
    [
      "existing customers",
      (d: DodoDocs["discounts"][number]) => (d.customer_eligibility = "existing"),
    ],
    [
      "a minimum order total",
      (d: DodoDocs["discounts"][number]) =>
        (d.currency_options = [
          { currency: "USD", is_default: true, minimum_subtotal: 2000, max_amount_possible: null },
        ]),
    ],
    [
      "a cap on a percentage",
      (d: DodoDocs["discounts"][number]) =>
        (d.currency_options = [
          { currency: "USD", is_default: true, minimum_subtotal: 0, max_amount_possible: 1000 },
        ]),
    ],
  ])("skips a code limited to %s instead of migrating it looser", async (_, change) => {
    const docs = docsWith((d) => {
      change(d.discounts[0]);
    });
    const p = await plan(emptyCatalog, { docs });
    expect(item(p, "dsc_0NYlaunch")).toMatchObject({
      action: "skip",
      reason: { code: "restrictions_unsupported" },
    });
  });

  it("skips a percentage below 1%", async () => {
    const docs = docsWith((d) => {
      d.discounts[0].amount = 50;
    });
    const p = await plan(emptyCatalog, { docs });
    expect(item(p, "dsc_0NYlaunch").reason?.code).toBe("discount_amount_unsupported");
  });

  it("warns about per-customer limits and plan changes, and maps one cycle to once", async () => {
    const p = await plan();
    expect(discountBody(p, "dsc_0NYwelcome")).toMatchObject({ duration: "once", percentage: 15 });
    expect(codes(p, "dsc_0NYwelcome")).toEqual(
      expect.arrayContaining(["per_customer_limit_not_migrated", "plan_change_not_migrated"]),
    );
    expect(discountBody(p, "dsc_0NYfriends")).toMatchObject({
      duration: "repeating",
      durationInMonths: 1200,
    });
  });

  it("skips a flat discount without a USD or EUR deduction", async () => {
    const docs = docsWith((d) => {
      d.discounts[1].currency_options = [
        { currency: "INR", is_default: true, minimum_subtotal: 0, max_amount_possible: 5000 },
      ];
    });
    const p = await plan(emptyCatalog, { docs });
    expect(item(p, "dsc_0NYflatFive").reason?.code).toBe("currency_unsupported");
  });

  it("lists what isn't migrated once", async () => {
    const p = await plan();
    expect(p.report.not_migrated.map((n) => n.kind)).toEqual([
      "customers",
      "subscriptions",
      "payments",
      "license_keys",
      "checkout_links",
      "webhooks",
      "meter_events",
    ]);
  });
});

describe("Dodo Payments migration against CREEM", () => {
  it("writes the catalog, uploads the files, and a second run is unchanged", async () => {
    const creem = fakeCreem();
    const first = await migrate(creem);
    expect(first.report.summary.failed).toBe(0);
    expect(first.dodo.slotPosts.map((s) => s.file.toString())).toEqual(
      expect.arrayContaining([
        fileBytes("dgf_0NYguidePdf").toString(),
        fileBytes("dgf_0NYlegacyZip").toString(),
      ]),
    );
    const writes = creem.writes().length;
    const second = await migrate(creem);
    expect(second.report.summary).toMatchObject({ create: 0, update: 0, failed: 0 });
    expect(creem.writes()).toHaveLength(writes);
    expect(second.dodo.slotPosts).toEqual([]);
  });

  it("clamps a discount's max_redemptions to CREEM's redeem_count when both stores exhaust the limit", async () => {
    const creem = fakeCreem();
    await migrate(creem);
    const stored = creem.state.discounts.find((d) => d.external_id === dodoKey("dsc_0NYlaunch"))!;
    expect(stored.max_redemptions).toBe(90);
    stored.redeem_count = 50;
    const docs = docsWith((d) => {
      d.discounts[0].times_used = 60;
    });

    const second = await migrate(creem, { docs });
    expect(item(second.checked, "dsc_0NYlaunch").error).toBeNull();
    expect(item({ report: second.report }, "dsc_0NYlaunch")).toMatchObject({ status: "done" });
    expect(item({ report: second.report }, "dsc_0NYlaunch").warnings).toContainEqual({
      code: "discount_redemptions_exhausted",
      message:
        "Dodo Payments and CREEM together used the redemption limit, so the CREEM limit becomes its 50 redemptions so far and the code can't be redeemed again.",
    });
    expect(stored.max_redemptions).toBe(50);

    const writes = creem.writes().length;
    const third = await migrate(creem, { docs });
    expect(item(third.checked, "dsc_0NYlaunch").action).toBe("unchanged");
    expect(creem.writes()).toHaveLength(writes);
  });
});

describe("creem migrate dodo", () => {
  const base = ["migrate", "dodo", "--dodo-api-key", DODO_KEY, "--dodo-mode", "test"];
  function setup() {
    const dodo = dodoFetch();
    vi.stubGlobal("fetch", dodo.fetcher);
    const creem = fakeCreem();
    const h = harness(creem.client);
    return { dodo, creem, h };
  }

  it("fails before any fetch without a key or with an unknown mode", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    vi.stubEnv("DODO_PAYMENTS_API_KEY", "");
    const h = harness();
    const noKey = await h.run(["migrate", "dodo", "--json"]);
    expect(noKey.code).toBe(2);
    expect(JSON.parse(noKey.stderr).error.message).toContain("--dodo-api-key");
    const badMode = await h.run([
      "migrate",
      "dodo",
      "--json",
      "--dodo-api-key",
      "x",
      "--dodo-mode",
      "staging",
    ]);
    expect(badMode.code).toBe(2);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("--json prints the plan as a versioned report and writes nothing", async () => {
    const { creem, h } = setup();
    const r = await h.run(["--json", ...base]);
    expect(r.code, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({
      schema: "creem.migration_report",
      version: 1,
      mode: "plan",
      source: { provider: "dodo", store_id: DODO_BUSINESS_ID, store_name: "Example Studio" },
    });
    expect(creem.writes()).toEqual([]);
  });

  it("reads the key from DODO_PAYMENTS_API_KEY and never prints it or sends it to CREEM", async () => {
    const { creem, h, dodo } = setup();
    vi.stubEnv("DODO_PAYMENTS_API_KEY", DODO_KEY);
    const r = await h.run(["--json", "migrate", "dodo", "--dodo-mode", "test", "--yes"]);
    expect(r.code, r.stderr).toBe(0);
    expect(dodo.requests.length).toBeGreaterThan(0);
    expect(JSON.stringify(creem.calls)).not.toContain(DODO_KEY);
    expect(r.stdout + r.stderr).not.toContain(DODO_KEY);
    for (const req of dodo.requests) expect(req.method).toBe("GET");
  });

  it("keeps the key out of errors", async () => {
    const dodo = dodoFetch();
    dodo.fail("/me");
    vi.stubGlobal("fetch", dodo.fetcher);
    const h = harness(fakeCreem().client);
    const r = await h.run(["--json", ...base]);
    expect(r.code).not.toBe(0);
    expect(r.stdout + r.stderr).not.toContain(DODO_KEY);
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

  it.each([false, true])("is idempotent with --include-archived %s", async (archived) => {
    const { creem, h } = setup();
    const args = ["--json", ...base, "--yes", ...(archived ? ["--include-archived"] : [])];
    expect((await h.run(args)).code).toBe(0);
    const writes = creem.writes().length;
    const second = JSON.parse((await h.run(args)).stdout);
    expect(creem.writes()).toHaveLength(writes);
    expect(second.summary).toMatchObject({ create: 0, update: 0, failed: 0 });
    expect(second.items.some((i: { source: { id: string } }) => i.source.id === P.archived)).toBe(
      archived,
    );
  });

  it("warns when the Dodo Payments mode differs from the CREEM key's, and refuses a key of the other mode", async () => {
    const docs = docsWith((d) => {
      d.business.live_mode = true;
    });
    vi.stubGlobal("fetch", dodoFetch(docs, { host: "live.dodopayments.com" }).fetcher);
    const h = harness(fakeCreem().client);
    const live = await h.run(["migrate", "dodo", "--dodo-api-key", DODO_KEY, "--dry-run"]);
    expect(live.code, live.stderr).toBe(0);
    expect(live.stderr).toContain("read in live mode and the CREEM key is a test key");
    // The fixture business is a test-mode one: reading it as live is refused.
    vi.stubGlobal("fetch", dodoFetch(dodoDocs(), { host: "live.dodopayments.com" }).fetcher);
    const mismatch = await h.run(["--json", "migrate", "dodo", "--dodo-api-key", DODO_KEY]);
    expect(mismatch.code).toBe(2);
    expect(JSON.parse(mismatch.stderr.slice(mismatch.stderr.indexOf("{"))).error.message).toContain(
      "test mode key",
    );
  });

  it("prints the plan and says what isn't migrated", async () => {
    const { h } = setup();
    const r = await h.run([...base, "--dry-run"]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain("Dodo Payments → CREEM");
    expect(r.stdout).toContain("Meters");
    expect(r.stdout).toContain("Not migrated: customers");
    expect(r.stdout).toContain("meter usage history");
  });
});
