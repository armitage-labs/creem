import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { harness } from "./helpers";
import { fakeCreem, productGroupJson, productJson, type CreemState } from "./migrate-fixtures";
import { ACCOUNT_ID, ID, STRIPE_KEY, stripeDocs, stripeFetch } from "./migrate-stripe-fixtures";
import { fetchStripeCatalog, stripeClient } from "../src/lib/migration/stripe/source";
import { fromStripe } from "../src/lib/migration/stripe/map";
import { readCreemCatalog, type CreemCatalog } from "../src/lib/migration/catalog";
import type { MigrationRequest } from "../src/lib/migration/plan";
import { DryRunIgnoredError, checkMigration, executeMigration } from "../src/lib/migration/writer";
import { adoptionMatcher, type MigrationPlan } from "../src/lib/migration/plan";
import {
  MIGRATION_REPORT_SCHEMA,
  MIGRATION_REPORT_VERSION,
  migrationExitCode,
  newItem,
  summarize,
  type MigrationItem,
} from "../src/lib/migration/report";

afterEach(() => vi.unstubAllGlobals());

type Json = Record<string, any>;

const meterJson = (id: string, fields: Record<string, unknown> = {}) => ({
  id,
  store_id: "sto_1",
  name: "API calls",
  event_name: "api_call",
  aggregation: "sum",
  aggregation_property: "calls",
  filter: { conjunction: "and", clauses: [] },
  unit_label: "call",
  status: "active",
  external_id: null,
  locked: false,
  created_at: "2026-11-01T00:00:00.000Z",
  updated_at: "2026-11-01T00:00:00.000Z",
  ...fields,
});

function planOf(items: MigrationItem[], requests: MigrationPlan["requests"]): MigrationPlan {
  return {
    requests,
    answerErrors: [],
    productGroupOf: {},
    report: {
      schema: MIGRATION_REPORT_SCHEMA,
      version: MIGRATION_REPORT_VERSION,
      source: { provider: "test", store_id: "s", store_name: "S", currency: "USD" },
      mode: "plan",
      summary: summarize(items),
      items,
      proposals: [],
      not_migrated: [],
      fetch_failures: [],
    },
  };
}

describe("shared layer: adopting a meter", () => {
  it("proposes an unkeyed meter with the same name, and adopts it only when answered", () => {
    const meters = [
      { id: "mtr_1", externalId: null, name: "API  Calls" },
      { id: "mtr_2", externalId: "other", name: "API calls" },
    ];
    const item = newItem({
      kind: "meter",
      key: "mtr_stripe",
      name: "api calls",
      source: { type: "meter", id: "mtr_stripe" },
      action: "skip",
    });
    const pending = adoptionMatcher({});
    const unanswered = pending.match(
      "meter",
      "mtr_stripe",
      new Map(),
      meters,
      meters,
      () => [],
      item,
    );
    expect(unanswered.pending?.map((m) => m.id)).toEqual(["mtr_1"]);
    expect(pending.proposals).toMatchObject([{ id: "adopt:mtr_stripe", kind: "meter" }]);
    expect(pending.unconfirmed("meter", "mtr_stripe", unanswered.pending!).message).toContain(
      "Creem meter mtr_1",
    );

    const answered = adoptionMatcher({ "adopt:mtr_stripe": "mtr_1" });
    const adopted = { ...item, changes: [] };
    expect(
      answered.match("meter", "mtr_stripe", new Map(), meters, meters, () => [], adopted).existing
        ?.id,
    ).toBe("mtr_1");
    expect(adopted.adopted_from).toBe("mtr_1");
    expect(answered.proposals[0]).toMatchObject({ decision: "accepted", creem_id: "mtr_1" });
  });

  /** An adopted meter, 100 products, then one product with a usage price on the meter. */
  function adoptedMeterPlan(meterId: string) {
    const meter = newItem({
      kind: "meter",
      key: "mtr_stripe",
      name: "API calls",
      source: { type: "meter", id: "mtr_stripe" },
      action: "update",
      status: "pending",
      creem_id: meterId,
      adopted_from: meterId,
      changes: ["external_id"],
    });
    const product = (key: string) =>
      newItem({
        kind: "product",
        key,
        name: key,
        source: { type: "price", id: key },
        action: "create",
        status: "pending",
      });
    const keys = [...Array.from({ length: 100 }, (_, i) => `price_${i}`), "price_usage"];
    return planOf(
      [meter, ...keys.map(product)],
      [
        {
          type: "adopt_meter",
          key: "mtr_stripe",
          request: {
            id: meterId,
            updateMeterApiRequestDto: { externalId: "mtr_stripe", name: "API calls v2" },
          },
        },
        ...keys.map(
          (key): MigrationRequest => ({
            type: "upsert_product",
            key,
            request: {
              createProductRequestEntity: {
                externalId: key,
                name: key,
                description: key,
                price: 1000,
                currency: "USD",
                billingType: "recurring",
                billingPeriod: "every-month",
                ...(key === "price_usage"
                  ? {
                      usagePrices: [
                        { meterExternalId: "mtr_stripe", unitPrice: 1, settlementMode: "postpaid" },
                      ],
                    }
                  : {}),
              },
            },
          }),
        ),
      ],
    );
  }

  it("validates a product priced on an adopted meter in the batch of the meter's PATCH, and takes Creem's changes of the adoption", async () => {
    const creem = fakeCreem({ meters: [meterJson("mtr_1")] });
    const checked = await checkMigration(creem.client, adoptedMeterPlan("mtr_1"));
    const batches = creem
      .validations()
      .map((c) => c.body!.items as { kind: string; id?: string; body: Json }[]);
    expect(batches.map((b) => b.length)).toEqual([100, 2]);
    expect(batches[1]).toEqual([
      expect.objectContaining({ kind: "meter", id: "mtr_1" }),
      expect.objectContaining({
        kind: "product",
        body: expect.objectContaining({ external_id: "price_usage" }),
      }),
    ]);
    expect(checked.report.items.filter((i) => i.status === "failed")).toEqual([]);
    expect(item(checked, "mtr_stripe", "meter").changes).toEqual(["external_id", "name"]);
    expect(creem.writes()).toEqual([]);
  });

  it("fails a product priced on an adopted meter Creem's check refuses", async () => {
    const creem = fakeCreem();
    const checked = await checkMigration(creem.client, adoptedMeterPlan("mtr_gone"));
    expect(item(checked, "mtr_stripe", "meter")).toMatchObject({ status: "failed" });
    expect(item(checked, "price_usage", "product")).toMatchObject({
      status: "failed",
      error: { code: "dependency_failed" },
    });
    expect(item(checked, "price_0", "product").status).toBe("pending");
  });

  it("checks the adoption PATCH with validate (by id), then sends it as a dry run and for real", async () => {
    const creem = fakeCreem({ meters: [meterJson("mtr_1")] });
    const item = newItem({
      kind: "meter",
      key: "mtr_stripe",
      name: "API calls",
      source: { type: "meter", id: "mtr_stripe" },
      action: "update",
      status: "pending",
      creem_id: "mtr_1",
      adopted_from: "mtr_1",
      changes: ["external_id"],
    });
    const plan = planOf(
      [item],
      [
        {
          type: "adopt_meter",
          key: "mtr_stripe",
          request: {
            id: "mtr_1",
            updateMeterApiRequestDto: { externalId: "mtr_stripe", name: "API calls" },
          },
        },
      ],
    );
    const checked = await checkMigration(creem.client, plan);
    expect(checked.report.items[0]).toMatchObject({ status: "pending", action: "update" });
    expect(creem.validations()[0].body).toEqual({
      items: [
        { kind: "meter", id: "mtr_1", body: { external_id: "mtr_stripe", name: "API calls" } },
      ],
    });
    expect(creem.writes()).toEqual([]);

    const report = await executeMigration(creem.client, checked, { files: {}, delayMs: 0 });
    expect(report.items[0]).toMatchObject({ status: "done", creem_id: "mtr_1" });
    const patches = creem.calls.filter((c) => c.method === "PATCH");
    expect(patches.map((c) => [c.path, c.dryRun ?? false])).toEqual([
      ["/v1/meters/mtr_1", true],
      ["/v1/meters/mtr_1", false],
    ]);
    expect(creem.state.meters[0].external_id).toBe("mtr_stripe");
  });
});

async function stripeObjects(
  options: {
    includeArchived?: boolean;
    pageSize?: number;
    docs?: ReturnType<typeof stripeDocs>;
  } = {},
) {
  const stripe = stripeFetch(options.docs, { pageSize: options.pageSize });
  const client = stripeClient(STRIPE_KEY, { fetch: stripe.fetcher });
  return {
    ...(await fetchStripeCatalog(client, { includeArchived: options.includeArchived })),
    stripe,
  };
}
const paths = (requests: { url: string }[]) => requests.map((r) => new URL(r.url).pathname);

describe("Stripe source", () => {
  it("reads the account, active products and prices, active meters and webhook endpoints with GETs only", async () => {
    const { objects, failures, stripe } = await stripeObjects();
    expect(failures).toEqual([]);
    expect(objects.account).toEqual({ id: ACCOUNT_ID, name: "eng2012 sandbox", currency: "EUR" });
    expect(objects.products.map((p) => p.id)).not.toContain(ID.productOld);
    expect(objects.products).toHaveLength(10);
    expect(objects.prices.map((p) => p.id)).not.toContain(ID.priceProLegacy);
    expect(objects.prices.map((p) => p.id)).toContain(ID.priceOld);
    expect(objects.prices.find((p) => p.id === ID.priceUkGbp)?.currency_options).toHaveProperty(
      "usd",
    );
    expect(objects.meters.map((m) => m.id)).toEqual(
      expect.arrayContaining([ID.meterCalls, ID.meterUsers, ID.meterStorage]),
    );
    expect(objects.webhookEndpoints).toBe(0);
    expect(new Set(paths(stripe.requests))).toEqual(
      new Set([
        "/v1/account",
        "/v1/products",
        "/v1/prices",
        "/v1/billing/meters",
        "/v1/coupons",
        "/v1/promotion_codes",
        "/v1/webhook_endpoints",
      ]),
    );
    for (const r of stripe.requests) {
      expect(new URL(r.url).hostname).toBe("api.stripe.com");
      expect(r.authorization).toBe(`Bearer ${STRIPE_KEY}`);
    }
    const query = (path: string) =>
      new URL(stripe.requests.find((r) => new URL(r.url).pathname === path)!.url).searchParams;
    expect(query("/v1/products").get("active")).toBe("true");
    expect(query("/v1/prices").get("active")).toBe("true");
    expect(query("/v1/billing/meters").get("status")).toBe("active");
  });

  it("reads inactive products and prices too with includeArchived", async () => {
    const { objects } = await stripeObjects({ includeArchived: true });
    expect(objects.products.map((p) => p.id)).toContain(ID.productOld);
    expect(objects.prices.map((p) => p.id)).toContain(ID.priceProLegacy);
    expect(objects.prices).toHaveLength(15);
  });

  it("reads every page of a list", async () => {
    const { objects, stripe } = await stripeObjects({ pageSize: 4 });
    expect(objects.prices).toHaveLength(14);
    expect(paths(stripe.requests).filter((p) => p === "/v1/prices")).toHaveLength(4);
  });

  it("lists webhook endpoints as unknown when the key may not read them", async () => {
    const stripe = stripeFetch();
    stripe.fail("/v1/webhook_endpoints", 403, {
      error: {
        type: "invalid_request_error",
        code: "secret_key_required",
        message: "The provided key does not have the required permissions.",
      },
    });
    const { objects, failures } = await fetchStripeCatalog(
      stripeClient(STRIPE_KEY, { fetch: stripe.fetcher }),
    );
    expect(failures).toEqual([]);
    expect(objects.webhookEndpoints).toBeNull();
  });

  it("reports a list it couldn't read as a fetch failure, without the key", async () => {
    const stripe = stripeFetch();
    stripe.fail("/v1/prices", 403, {
      error: {
        type: "invalid_request_error",
        message: `The provided key '${STRIPE_KEY.slice(0, 12)}***' does not have the required permissions for this endpoint.`,
      },
    });
    const { failures } = await fetchStripeCatalog(
      stripeClient(STRIPE_KEY, { fetch: stripe.fetcher, maxNetworkRetries: 0 }),
    );
    expect(failures).toEqual([{ kind: "prices", message: expect.stringContaining("permissions") }]);
    expect(JSON.stringify(failures)).not.toContain(STRIPE_KEY);
  });

  it("redacts the supplied key and any Stripe key shape from a fetch failure", async () => {
    const stripe = stripeFetch();
    stripe.fail("/v1/prices", 403, {
      error: {
        type: "invalid_request_error",
        message: `The provided key '${STRIPE_KEY}' does not have the required permissions.`,
      },
    });
    stripe.fail("/v1/products", 403, {
      error: {
        type: "invalid_request_error",
        message:
          "The provided key 'rk_live_51Ab…***…1234' on account acct_1Xyz does not have the required permissions.",
      },
    });
    const { failures } = await fetchStripeCatalog(
      stripeClient(STRIPE_KEY, { fetch: stripe.fetcher, maxNetworkRetries: 0 }),
      { secrets: [STRIPE_KEY] },
    );
    expect(failures.map((f) => f.kind)).toEqual(["products", "prices"]);
    for (const f of failures) {
      expect(f.message).toContain("permissions");
      expect(f.message).not.toMatch(/\b(rk|sk)_(live|test)_/);
      expect(f.message).not.toContain("1234");
    }
    expect(JSON.stringify(failures)).not.toContain(STRIPE_KEY);
  });

  it("throws the authentication error of a refused key", async () => {
    const stripe = stripeFetch();
    stripe.fail("/v1/account", 401, {
      error: {
        type: "invalid_request_error",
        message: "Invalid API Key provided: rk_test_****0000",
      },
    });
    await expect(
      fetchStripeCatalog(stripeClient(STRIPE_KEY, { fetch: stripe.fetcher })),
    ).rejects.toMatchObject({ type: "StripeAuthenticationError" });
  });
});

const GOLDEN = join(__dirname, "fixtures", "stripe", "golden");
const KEY = /^[A-Za-z0-9_.:-]{1,255}$/;
const emptyCatalog: CreemCatalog = { products: [], productGroups: [], discounts: [], meters: [] };

async function plan(
  catalog: CreemCatalog = emptyCatalog,
  options: Parameters<typeof fromStripe>[2] = {},
  docs = stripeDocs(),
) {
  const { objects } = await stripeObjects({ includeArchived: options.includeArchived, docs });
  return fromStripe(objects, catalog, options);
}
const item = (p: Pick<MigrationPlan, "report">, key: string, kind?: string) =>
  p.report.items.find((i) => i.key === key && (!kind || i.kind === kind))!;
const request = (p: MigrationPlan, key: string, type?: MigrationRequest["type"]) =>
  p.requests.find((r) => r.key === key && (!type || r.type === type))!;
const productBody = (p: MigrationPlan, key: string) => {
  const r = request(p, key, "upsert_product");
  return r?.type === "upsert_product" ? r.request.createProductRequestEntity : undefined;
};

describe("fromStripe against an empty Creem store", () => {
  it("matches the golden requests and report", async () => {
    const p = await plan(emptyCatalog, { now: NOW });
    await expect(JSON.stringify(p.requests, null, 2) + "\n").toMatchFileSnapshot(
      join(GOLDEN, "empty-store.requests.json"),
    );
    await expect(JSON.stringify(p.report, null, 2) + "\n").toMatchFileSnapshot(
      join(GOLDEN, "empty-store.report.json"),
    );
  });

  it("is pure: the same input gives the same plan, and the input is not changed", async () => {
    const { objects } = await stripeObjects();
    const frozen = structuredClone(objects);
    const deepFreeze = (o: any): any => {
      for (const v of Object.values(o)) if (v && typeof v === "object") deepFreeze(v);
      return Object.freeze(o);
    };
    deepFreeze(objects);
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const a = fromStripe(objects, emptyCatalog);
    expect(fromStripe(objects, emptyCatalog)).toEqual(a);
    expect(objects).toEqual(frozen);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("puts every fetched Stripe object in an item or in not_migrated", async () => {
    const { objects } = await stripeObjects();
    const p = fromStripe(objects, emptyCatalog);
    const sources = new Set(p.report.items.flatMap((i) => [i.source.id, i.source.product_id]));
    for (const o of [...objects.products, ...objects.prices, ...objects.meters])
      expect(sources.has(o.id), o.id).toBe(true);
    expect(p.report.not_migrated.map((n) => n.kind)).toEqual(
      expect.arrayContaining(["customers", "subscriptions", "redemptions", "webhooks"]),
    );
  });

  it("keys a price by its lookup key when Creem takes it, else by its id; never by a name", async () => {
    const p = await plan();
    expect(item(p, "eng2012_pro_yearly")).toMatchObject({
      source: { type: "price", id: ID.priceProYearly, product_id: ID.productPro },
    });
    expect(productBody(p, "eng2012_pro_yearly")?.metadata).not.toHaveProperty("stripe_lookup_key");
    const monthly = item(p, ID.priceProMonthly);
    expect(productBody(p, ID.priceProMonthly)?.metadata).toMatchObject({
      stripe_lookup_key: "Pro Monthly 2024",
    });
    expect(monthly.warnings).toContainEqual({
      code: "lookup_key_replaced",
      message: expect.stringContaining('"Pro Monthly 2024"'),
    });
    const ids = new Set<string>([ID.priceProMonthly, ...Object.values(ID), "eng2012_pro_yearly"]);
    for (const i of p.report.items) {
      expect(i.key).toMatch(KEY);
      expect(ids.has(i.key), i.key).toBe(true);
    }
  });

  it("maps a sum meter with its payload key, and takes the unit label from the product of its metered price", async () => {
    const p = await plan();
    expect(request(p, ID.meterCalls)).toEqual({
      type: "upsert_meter",
      key: ID.meterCalls,
      request: {
        createMeterApiRequestDto: {
          externalId: ID.meterCalls,
          name: "eng2012 API calls",
          eventName: "eng2012_api_call",
          aggregation: "sum",
          aggregationProperty: "calls",
          unitLabel: "API call",
        },
      },
    });
    expect(item(p, ID.meterCalls).warnings).toEqual([]);
  });

  it("maps a count meter, with the event name as unit label and a warning when no product names one", async () => {
    const p = await plan();
    const r = request(p, ID.meterUsers);
    expect(r.type === "upsert_meter" && r.request.createMeterApiRequestDto).toEqual({
      externalId: ID.meterUsers,
      name: "eng2012 Active users",
      eventName: "eng2012_active_user",
      aggregation: "count",
      unitLabel: "eng2012_active_user",
    });
    expect(item(p, ID.meterUsers).warnings.map((w) => w.code)).toEqual([
      "unit_label_from_event_name",
    ]);
  });

  it("skips a `last` meter", async () => {
    const p = await plan();
    expect(item(p, ID.meterStorage)).toMatchObject({
      kind: "meter",
      action: "skip",
      reason: { code: "aggregation_unsupported" },
    });
    expect(request(p, ID.meterStorage)).toBeUndefined();
  });

  it("maps monthly and yearly prices of one product to two products named by their nickname", async () => {
    const p = await plan();
    expect(productBody(p, ID.priceProMonthly)).toMatchObject({
      externalId: ID.priceProMonthly,
      name: "eng2012-Pro - Monthly",
      description: "All features for growing teams.",
      price: 2900,
      currency: "USD",
      billingType: "recurring",
      billingPeriod: "every-month",
    });
    expect(productBody(p, "eng2012_pro_yearly")).toMatchObject({
      name: "eng2012-Pro - Yearly",
      price: 29000,
      billingPeriod: "every-year",
    });
  });

  it("names a product of one price by the product alone, and one without a nickname by its interval", async () => {
    const p = await plan();
    expect(productBody(p, ID.priceEbook)).toMatchObject({
      name: "eng2012-Ebook",
      description: "eng2012-Ebook",
      price: 900,
      currency: "EUR",
      billingType: "onetime",
    });
  });

  it("counts only the prices that map when naming, so a skipped or archived price renames nothing", async () => {
    const p = await plan();
    expect(productBody(p, ID.priceUsageBase)?.name).toBe("eng2012-Usage plan");
    expect(productBody(p, ID.priceWeekly)?.name).toBe("eng2012-Cycles");
    const docs = stripeDocs();
    docs.prices.data = docs.prices.data.filter((price) => price.id !== ID.priceProYearly);
    const active = await plan(emptyCatalog, {}, structuredClone(docs));
    const all = await plan(emptyCatalog, { includeArchived: true }, structuredClone(docs));
    expect(productBody(active, ID.priceProMonthly)?.name).toBe("eng2012-Pro");
    expect(productBody(all, ID.priceProMonthly)?.name).toBe("eng2012-Pro");
    expect(productBody(all, ID.priceProLegacy)?.name).toBe("eng2012-Pro - Legacy monthly");
  });

  it("names a price without a nickname by its interval, and adds the currency when two names would be the same", async () => {
    const docs = stripeDocs();
    const monthly = docs.prices.data.find((price) => price.id === ID.priceProMonthly)!;
    monthly.nickname = null;
    docs.prices.data.push({
      ...structuredClone(monthly),
      id: "price_eng2012_pro_monthly_eur",
      currency: "eur",
      lookup_key: null,
    });
    const p = await plan(emptyCatalog, {}, docs);
    expect(productBody(p, ID.priceProMonthly)?.name).toBe("eng2012-Pro - Monthly (USD)");
    expect(productBody(p, "price_eng2012_pro_monthly_eur")?.name).toBe(
      "eng2012-Pro - Monthly (EUR)",
    );
    expect(productBody(p, "eng2012_pro_yearly")?.name).toBe("eng2012-Pro - Yearly");

    // An archived twin in another currency doesn't rename the active price.
    const withArchived = stripeDocs();
    for (const price of withArchived.prices.data)
      if (price.id === ID.priceProMonthly || price.id === ID.priceProYearly) price.nickname = null;
    const usd = withArchived.prices.data.find((price) => price.id === ID.priceProMonthly)!;
    withArchived.prices.data.push({
      ...structuredClone(usd),
      id: "price_eng2012_pro_monthly_eur",
      currency: "eur",
      lookup_key: null,
      active: false,
    });
    const active = await plan(emptyCatalog, {}, structuredClone(withArchived));
    const all = await plan(emptyCatalog, { includeArchived: true }, structuredClone(withArchived));
    expect(productBody(active, ID.priceProMonthly)?.name).toBe("eng2012-Pro - Monthly");
    expect(productBody(all, ID.priceProMonthly)?.name).toBe("eng2012-Pro - Monthly");
    expect(productBody(all, "price_eng2012_pro_monthly_eur")?.name).toBe(
      "eng2012-Pro - Monthly (EUR)",
    );
  });

  it("sends the Stripe product's and price's metadata with the migrator's own keys", async () => {
    const p = await plan();
    expect(productBody(p, ID.priceProMonthly)?.metadata).toEqual({
      eng2012_seed: "pro-monthly",
      tier: "pro",
      plan: "pro-monthly",
      stripe_product_id: ID.productPro,
      stripe_price_id: ID.priceProMonthly,
      stripe_lookup_key: "Pro Monthly 2024",
    });
  });

  it("maps a weekly price to a custom billing period, and skips one Creem can't bill", async () => {
    const p = await plan();
    expect(productBody(p, ID.priceWeekly)).toMatchObject({
      name: "eng2012-Cycles",
      billingPeriod: "custom",
      recurringInterval: "week",
      recurringIntervalCount: 1,
    });
    expect(item(p, ID.priceLong)).toMatchObject({
      name: "eng2012-Cycles - Every 400 days",
      action: "skip",
      reason: { code: "billing_interval_unsupported" },
    });
  });

  it("maps a one-time custom amount to pay what you want and drops the maximum with a warning", async () => {
    const p = await plan();
    expect(productBody(p, ID.priceDonation)).toMatchObject({
      price: 500,
      payWhatYouWant: true,
      suggestedPrice: 1500,
      billingType: "onetime",
    });
    expect(item(p, ID.priceDonation).warnings).toEqual([
      { code: "pwyw_maximum_dropped", message: expect.stringContaining("10000") },
    ]);
  });

  it("skips a metered price on a meter, and still migrates the meter and the product's licensed price", async () => {
    const p = await plan();
    expect(item(p, ID.priceUsageMetered)).toMatchObject({
      action: "skip",
      source: { type: "price", id: ID.priceUsageMetered, product_id: ID.productUsage },
      reason: { code: "usage_price_without_base_price" },
    });
    expect(item(p, ID.priceMeteredOnly).reason?.code).toBe("usage_price_without_base_price");
    expect(item(p, ID.meterCalls).action).toBe("create");
    expect(item(p, ID.priceUsageBase).action).toBe("create");
  });

  it("skips a legacy metered price, a tiered price and a transform_quantity price", async () => {
    const p = await plan();
    expect(item(p, ID.priceLegacyUsage).reason?.code).toBe("legacy_metered_usage");
    expect(item(p, ID.priceTiered).reason?.code).toBe("tiered_pricing");
    expect(item(p, ID.priceSeats).reason?.code).toBe("transform_quantity");
  });

  it("skips a GBP price and names its USD and EUR currency options as a hint", async () => {
    const p = await plan();
    const gbp = item(p, ID.priceUkGbp);
    expect(gbp.reason?.code).toBe("currency_unsupported");
    expect(gbp.reason?.message).toContain("GBP");
    expect(gbp.reason?.message).toContain("USD 1900");
    expect(gbp.reason?.message).toContain("EUR 1700");
  });

  it("lists webhook endpoints once as not catalog data, and redemption history once", async () => {
    const p = await plan();
    expect(p.report.not_migrated).toContainEqual({
      kind: "webhooks",
      reason: { code: "not_catalog", message: expect.stringContaining("webhook") },
    });
    expect(p.report.not_migrated).toContainEqual({
      kind: "redemptions",
      reason: { code: "out_of_scope", message: expect.stringContaining("Redemption history") },
    });
    expect(p.report.not_migrated.map((n) => n.kind)).not.toContain("coupons");
    expect(p.report.source).toEqual({
      provider: "stripe",
      store_id: ACCOUNT_ID,
      store_name: "eng2012 sandbox",
      currency: "EUR",
    });
  });

  it("names no store currency when the key may not read the account", async () => {
    const stripe = stripeFetch();
    stripe.fail("/v1/account", 403, {
      error: {
        type: "invalid_request_error",
        message: "The key does not have the required permissions.",
      },
    });
    const { objects } = await fetchStripeCatalog(
      stripeClient(STRIPE_KEY, { fetch: stripe.fetcher, maxNetworkRetries: 0 }),
    );
    const p = fromStripe(objects, emptyCatalog);
    expect(p.report.source).toEqual({
      provider: "stripe",
      store_id: "",
      store_name: "",
      currency: null,
    });
  });

  it("skips an active price of an archived product, unless archived objects are included", async () => {
    const p = await plan();
    expect(item(p, ID.priceOld)).toMatchObject({
      action: "skip",
      reason: { code: "archived" },
    });
    expect(p.report.items.map((i) => i.key)).not.toContain(ID.priceProLegacy);
  });

  it("writes inactive prices and products as archived products with --include-archived", async () => {
    const p = await plan(emptyCatalog, { includeArchived: true });
    expect(productBody(p, ID.priceOld)).toMatchObject({
      name: "eng2012-Old plan",
      status: "archived",
    });
    expect(productBody(p, ID.priceProLegacy)).toMatchObject({
      name: "eng2012-Pro - Legacy monthly",
      price: 1900,
      status: "archived",
    });
    expect(productBody(p, ID.priceProMonthly)).not.toHaveProperty("status");
  });

  it("fails both prices when one's lookup key is the other's id, and writes neither", async () => {
    const docs = stripeDocs();
    const ebook = docs.prices.data.find((price) => price.id === ID.priceEbook)!;
    ebook.lookup_key = ID.priceSeats;
    const p = await plan(emptyCatalog, {}, docs);
    const colliding = p.report.items.filter((i) => i.key === ID.priceSeats);
    expect(colliding.map((i) => i.source.id).sort()).toEqual([ID.priceEbook, ID.priceSeats].sort());
    for (const i of colliding) {
      expect(i).toMatchObject({ action: "skip", status: "failed", creem_id: null });
      expect(i.error).toMatchObject({ code: "key_collision", status: null });
      expect(i.error?.message).toContain(ID.priceEbook);
      expect(i.error?.message).toContain(ID.priceSeats);
    }
    expect(p.requests.filter((r) => r.key === ID.priceSeats)).toEqual([]);
    expect(p.report.summary.failed).toBe(2);
    expect(migrationExitCode(p.report)).toBe(8);
  });

  it("reports a product without a price", async () => {
    const docs = stripeDocs();
    docs.prices.data = docs.prices.data.filter((x) => x.product !== ID.productEbook);
    const p = await plan(emptyCatalog, {}, docs);
    expect(item(p, ID.productEbook)).toMatchObject({
      kind: "product",
      source: { type: "product", id: ID.productEbook },
      action: "skip",
      reason: { code: "no_price" },
    });
  });
});

const catalogOf = (state: Partial<CreemState>) =>
  readCreemCatalog(fakeCreem(state).client, { meters: true });

describe("fromStripe against a store with Creem objects", () => {
  it("updates a product that already has the key, keeping the merchant's metadata", async () => {
    const catalog = await catalogOf({
      products: [
        productJson("prod_1", {
          name: "Pro yearly",
          external_id: "eng2012_pro_yearly",
          billing_type: "recurring",
          billing_period: "every-year",
          metadata: { crm: "42", tier: "old" },
        }),
      ],
    });
    const p = await plan(catalog);
    expect(item(p, "eng2012_pro_yearly")).toMatchObject({
      action: "update",
      status: "pending",
      creem_id: "prod_1",
      adopted_from: null,
    });
    expect(p.report.proposals).toEqual([]);
    expect(productBody(p, "eng2012_pro_yearly")?.metadata).toEqual({
      crm: "42",
      tier: "pro",
      eng2012_seed: "pro-yearly",
      stripe_product_id: ID.productPro,
      stripe_price_id: ID.priceProYearly,
    });
  });

  it("proposes an unkeyed Creem product with the same name and writes nothing for it until answered", async () => {
    const catalog = await catalogOf({
      products: [productJson("prod_1", { name: "ENG2012-ebook " })],
    });
    const p = await plan(catalog);
    expect(p.report.proposals).toEqual([
      {
        id: `adopt:${ID.priceEbook}`,
        kind: "product",
        key: ID.priceEbook,
        name: "eng2012-Ebook",
        candidates: [
          {
            creem_id: "prod_1",
            creem_name: "ENG2012-ebook ",
            differences: ["price 1000 (Stripe: 900)"],
          },
        ],
        decision: "pending",
        creem_id: null,
      },
    ]);
    expect(item(p, ID.priceEbook)).toMatchObject({
      action: "skip",
      creem_id: "prod_1",
      reason: { code: "adoption_unconfirmed" },
    });
    expect(p.requests.filter((r) => r.key === ID.priceEbook)).toEqual([]);
  });

  it("adopts a confirmed match with a PATCH that gives it the key, written first", async () => {
    const catalog = await catalogOf({
      products: [productJson("prod_1", { name: "eng2012-Ebook" })],
    });
    const p = await plan(catalog, { adoption: { [`adopt:${ID.priceEbook}`]: "prod_1" } });
    expect(p.requests[0]).toMatchObject({
      type: "adopt_product",
      key: ID.priceEbook,
      request: {
        id: "prod_1",
        updateProductRequestEntity: { externalId: ID.priceEbook, price: 900 },
      },
    });
    expect(p.requests.slice(1, 3).map((r) => r.type)).toEqual(["upsert_meter", "upsert_meter"]);
    expect(item(p, ID.priceEbook)).toMatchObject({ action: "update", adopted_from: "prod_1" });
    expect(p.report.proposals[0]).toMatchObject({ decision: "accepted", creem_id: "prod_1" });
  });

  it("proposes moving the key when a migrated price got a new lookup key in Stripe, and moves it when answered", async () => {
    const docs = stripeDocs();
    docs.prices.data.find((price) => price.id === ID.priceDonation)!.lookup_key =
      "eng2012_donation";
    const catalog = await catalogOf({
      products: [
        productJson("prod_1", {
          name: "eng2012-Donation",
          external_id: ID.priceDonation,
          metadata: { stripe_price_id: ID.priceDonation, crm: "7" },
        }),
      ],
    });
    const open = await plan(catalog, {}, structuredClone(docs));
    expect(open.report.proposals).toEqual([
      expect.objectContaining({
        id: "adopt:eng2012_donation",
        key: "eng2012_donation",
        decision: "pending",
        candidates: [
          expect.objectContaining({
            creem_id: "prod_1",
            differences: expect.arrayContaining([
              `key ${ID.priceDonation} (Stripe: eng2012_donation)`,
            ]),
          }),
        ],
      }),
    ]);
    expect(item(open, "eng2012_donation")).toMatchObject({
      action: "skip",
      creem_id: "prod_1",
      reason: { code: "adoption_unconfirmed", message: expect.stringContaining(ID.priceDonation) },
    });
    expect(open.requests.filter((r) => r.key === "eng2012_donation")).toEqual([]);

    const moved = await plan(
      catalog,
      { adoption: { "adopt:eng2012_donation": "prod_1" } },
      structuredClone(docs),
    );
    expect(moved.answerErrors).toEqual([]);
    expect(moved.requests[0]).toMatchObject({
      type: "adopt_product",
      key: "eng2012_donation",
      request: {
        id: "prod_1",
        updateProductRequestEntity: {
          externalId: "eng2012_donation",
          metadata: expect.objectContaining({ crm: "7", stripe_price_id: ID.priceDonation }),
        },
      },
    });
    expect(item(moved, "eng2012_donation")).toMatchObject({
      action: "update",
      adopted_from: "prod_1",
    });
  });

  it("proposes an unkeyed Creem meter with the same name, and adopts it with a meter PATCH", async () => {
    const meter = {
      id: "mtr_1",
      store_id: "sto_1",
      name: "eng2012 api calls",
      event_name: "api_call",
      aggregation: "sum",
      aggregation_property: "value",
      filter: { conjunction: "and", clauses: [] },
      unit_label: "call",
      status: "active",
      external_id: null,
      locked: false,
      created_at: "2026-11-01T00:00:00.000Z",
      updated_at: "2026-11-01T00:00:00.000Z",
    };
    const catalog = await catalogOf({ meters: [meter] });
    const pending = await plan(catalog);
    expect(pending.report.proposals).toMatchObject([
      {
        kind: "meter",
        key: ID.meterCalls,
        candidates: [
          {
            creem_id: "mtr_1",
            differences: [
              "event name api_call (Stripe: eng2012_api_call)",
              "aggregation property value (Stripe: calls)",
              "unit label call (Stripe: API call)",
            ],
          },
        ],
      },
    ]);
    expect(item(pending, ID.meterCalls).reason?.code).toBe("adoption_unconfirmed");
    const adopted = await plan(catalog, { adoption: { [`adopt:${ID.meterCalls}`]: "mtr_1" } });
    expect(adopted.requests[0]).toEqual({
      type: "adopt_meter",
      key: ID.meterCalls,
      request: {
        id: "mtr_1",
        updateMeterApiRequestDto: {
          externalId: ID.meterCalls,
          name: "eng2012 API calls",
          aggregation: "sum",
          aggregationProperty: "calls",
        },
      },
    });
    expect(item(adopted, ID.meterCalls)).toMatchObject({
      action: "update",
      creem_id: "mtr_1",
      adopted_from: "mtr_1",
    });
  });

  it("rejects an --adopt answer for a key the run doesn't migrate", async () => {
    const p = await plan(emptyCatalog, { adoption: { "adopt:nope": "prod_1" } });
    expect(p.answerErrors.map((e) => e.code)).toEqual(["adoption_answer_invalid"]);
  });
});

/**
 * The shipped report contract (`creem.migration_report` v1, `report.ts`): the
 * exact keys and their types, checked at runtime against what the command prints.
 */
function assertReportSchema(report: any) {
  const keys = (o: any) => Object.keys(o).sort();
  const issueOk = (i: any) =>
    i === null || (keys(i).join() === "code,message" && typeof i.code === "string");
  expect(keys(report)).toEqual([
    "fetch_failures",
    "items",
    "mode",
    "not_migrated",
    "proposals",
    "schema",
    "source",
    "summary",
    "version",
  ]);
  expect(report.schema).toBe("creem.migration_report");
  expect(report.version).toBe(1);
  expect(["plan", "dry_run", "run"]).toContain(report.mode);
  expect(keys(report.source)).toEqual(["currency", "provider", "store_id", "store_name"]);
  expect(keys(report.summary)).toEqual([
    "create",
    "failed",
    "skip",
    "unchanged",
    "update",
    "warnings",
  ]);
  for (const item of report.items) {
    const allowed = [
      "action",
      "adopted_from",
      "changes",
      "creem_id",
      "error",
      "key",
      "kind",
      "name",
      "reason",
      "source",
      "status",
      "warnings",
    ];
    expect(keys(item).filter((k) => !["members", "features"].includes(k))).toEqual(allowed);
    expect(["meter", "product", "product_group", "discount", "file"]).toContain(item.kind);
    expect(["create", "update", "unchanged", "skip"]).toContain(item.action);
    expect([null, "pending", "done", "failed"]).toContain(item.status);
    expect(item.key).toMatch(KEY);
    expect(issueOk(item.reason)).toBe(true);
    for (const w of item.warnings) expect(issueOk(w)).toBe(true);
    if (item.error) expect(keys(item.error)).toEqual(["code", "hint", "message", "status"]);
    expect(Array.isArray(item.changes)).toBe(true);
  }
  for (const p of report.proposals) {
    expect(keys(p)).toEqual(["candidates", "creem_id", "decision", "id", "key", "kind", "name"]);
    expect(["pending", "accepted", "declined"]).toContain(p.decision);
    for (const c of p.candidates)
      expect(keys(c)).toEqual(["creem_id", "creem_name", "differences"]);
  }
  for (const n of report.not_migrated) {
    expect(keys(n)).toEqual(["kind", "reason"]);
    expect(issueOk(n.reason)).toBe(true);
  }
  for (const f of report.fetch_failures) expect(keys(f)).toEqual(["kind", "message"]);
}

describe("the migration report", () => {
  it("the golden report has the shipped schema", () => {
    assertReportSchema(JSON.parse(readFileSync(join(GOLDEN, "empty-store.report.json"), "utf8")));
  });
});

describe("the writer with a Stripe plan", () => {
  it("aborts when a dry run comes back without write_result.dry_run, and writes nothing more", async () => {
    const creem = fakeCreem();
    const checked = await checkMigration(creem.client, await plan());
    // The check dry-runs each group and discount write.
    const checks = creem.dryRuns().length;
    creem.ignoreDryRun = true;
    const run = executeMigration(creem.client, checked, { files: {}, delayMs: 0 });
    await expect(run).rejects.toBeInstanceOf(DryRunIgnoredError);
    const error = await run.catch((e) => e);
    // The ignored dry run wrote the first meter; nothing after it was sent.
    expect(creem.writes()).toEqual([]);
    expect(creem.dryRuns()).toHaveLength(checks + 1);
    expect(error.report.items.filter((i: MigrationItem) => i.status === "failed")).toHaveLength(1);
  });

  it("waits as long as Retry-After says after a 429", async () => {
    const creem = fakeCreem();
    let once = false;
    creem.fail(
      (c) => c.method === "POST" && c.path === "/v1/meters" && !c.dryRun && !once && (once = true),
      429,
      { code: "rate_limited", message: "Slow down" },
      { "retry-after": "3" },
    );
    const sleep = vi.fn(async () => {});
    const checked = await checkMigration(creem.client, await plan());
    const report = await executeMigration(creem.client, checked, { files: {}, delayMs: 0, sleep });
    expect(sleep).toHaveBeenCalledWith(3000);
    expect(report.summary.failed).toBe(0);
  });
});

describe("creem migrate stripe", () => {
  const base = ["migrate", "stripe", "--stripe-key", STRIPE_KEY];
  function setup(
    options: {
      isTTY?: boolean;
      confirm?: (message: string) => Promise<boolean>;
      state?: Partial<CreemState>;
      docs?: ReturnType<typeof stripeDocs>;
    } = {},
  ) {
    // The fixtures' promotion codes expire in 2027.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const stripe = stripeFetch(options.docs);
    vi.stubGlobal("fetch", stripe.fetcher);
    const creem = fakeCreem(options.state);
    const confirm = vi.fn(options.confirm ?? (async () => false));
    const h = harness(creem.client, { isTTY: options.isTTY ?? false, confirm });
    return { stripe, creem, h, confirm };
  }
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("fails before any prompt or fetch without --yes or a key outside a terminal", async () => {
    vi.stubEnv("STRIPE_API_KEY", "");
    const { h, stripe } = setup();
    expect((await h.run(["migrate", "stripe", "--stripe-key", STRIPE_KEY])).code).toBe(2);
    const noKey = await h.run(["--json", "migrate", "stripe"]);
    expect(noKey.code).toBe(2);
    expect(JSON.parse(noKey.stderr).error.message).toContain("--stripe-key");
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  it("--json without --yes prints the plan as a versioned report and writes nothing", async () => {
    const { creem, h } = setup();
    const r = await h.run(["--json", ...base]);
    expect(r.code, r.stderr).toBe(0);
    const report = JSON.parse(r.stdout);
    assertReportSchema(report);
    expect(report).toMatchObject({ mode: "plan", source: { provider: "stripe" } });
    // 2 meters, 6 products, 1 product group, 6 discounts.
    expect(report.summary).toMatchObject({ create: 15, skip: 12, failed: 0 });
    expect(creem.validations()).toHaveLength(1);
    expect(creem.writes()).toEqual([]);
  });

  it("takes the key from STRIPE_API_KEY", async () => {
    vi.stubEnv("STRIPE_API_KEY", STRIPE_KEY);
    const { h, stripe } = setup();
    const r = await h.run(["--json", "migrate", "stripe"]);
    expect(r.code, r.stderr).toBe(0);
    expect(stripe.requests[0].authorization).toBe(`Bearer ${STRIPE_KEY}`);
  });

  it("--yes checks with validate, then writes meters, products, the group and discounts, each after its dry run; a second run writes nothing", async () => {
    const { creem, h } = setup();
    const first = await h.run(["--json", ...base, "--yes"]);
    expect(first.code, first.stderr).toBe(0);
    const report = JSON.parse(first.stdout);
    assertReportSchema(report);
    expect(report.mode).toBe("run");
    expect(report.summary).toMatchObject({ create: 15, failed: 0 });
    const firstWrite = creem.calls.findIndex(
      (c) => c.method !== "GET" && !c.dryRun && c.path !== "/v1/catalog/validate",
    );
    expect(creem.calls.findIndex((c) => c.path === "/v1/catalog/validate")).toBeLessThan(
      firstWrite,
    );
    expect(creem.writes().map((c) => c.path)).toEqual([
      "/v1/meters",
      "/v1/meters",
      ...Array(6).fill("/v1/products"),
      "/v1/product-groups",
      ...Array(6).fill("/v1/discounts"),
    ]);
    for (const write of creem.writes()) {
      const index = creem.calls.indexOf(write);
      expect(creem.calls[index - 1]).toMatchObject({
        path: write.path,
        dryRun: true,
        body: write.body,
      });
    }
    expect(creem.state.meters).toHaveLength(2);
    expect(creem.state.products).toHaveLength(6);

    const writes = creem.writes().length;
    const second = await h.run(["--json", ...base, "--yes"]);
    expect(second.code, second.stderr).toBe(0);
    const again = JSON.parse(second.stdout);
    expect(again.summary).toMatchObject({ create: 0, update: 0, unchanged: 15 });
    expect(creem.writes()).toHaveLength(writes);
  });

  it("never sends the Stripe key to Creem, nor prints it", async () => {
    const { creem, h } = setup();
    const r = await h.run(["--json", ...base, "--yes"]);
    expect(JSON.stringify(creem.calls)).not.toContain(STRIPE_KEY);
    expect(r.stdout + r.stderr).not.toContain(STRIPE_KEY);
    const plain = await h.run([...base, "--dry-run"]);
    expect(plain.stdout + plain.stderr).not.toContain(STRIPE_KEY);
  });

  it("--include-archived writes inactive prices and products archived", async () => {
    const { creem, h } = setup();
    const r = await h.run(["--json", ...base, "--yes", "--include-archived"]);
    expect(r.code, r.stderr).toBe(0);
    const archived = creem.state.products.filter((p) => p.status === "archived");
    expect(archived.map((p) => p.external_id).sort()).toEqual(
      [ID.priceOld, ID.priceProLegacy].sort(),
    );
  });

  it("stops before the first write while a proposal is unanswered, even with --yes (exit 7)", async () => {
    const { creem, h } = setup({
      state: { products: [productJson("prod_1", { name: "eng2012-Ebook" })] },
    });
    const r = await h.run(["--json", ...base, "--yes"]);
    expect(r.code).toBe(7);
    expect(JSON.parse(r.stdout).proposals[0]).toMatchObject({
      key: ID.priceEbook,
      decision: "pending",
    });
    expect(creem.writes()).toEqual([]);
  });

  it("--adopt gives the confirmed match its key with a PATCH first", async () => {
    const { creem, h } = setup({
      state: { products: [productJson("prod_1", { name: "eng2012-Ebook" })] },
    });
    const r = await h.run(["--json", ...base, "--yes", "--adopt", `${ID.priceEbook}=prod_1`]);
    expect(r.code, r.stderr).toBe(0);
    expect(creem.writes()[0]).toMatchObject({ method: "PATCH", path: "/v1/products/prod_1" });
    expect(creem.state.products.find((p) => p.id === "prod_1")?.external_id).toBe(ID.priceEbook);
    expect(creem.state.products).toHaveLength(6);
  });

  it("--create-new-unmatched creates new products instead of adopting", async () => {
    const { creem, h } = setup({
      state: { products: [productJson("prod_1", { name: "eng2012-Ebook" })] },
    });
    const r = await h.run(["--json", ...base, "--yes", "--create-new-unmatched"]);
    expect(r.code, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout).proposals[0].decision).toBe("declined");
    expect(creem.state.products.find((p) => p.id === "prod_1")?.external_id).toBeNull();
    expect(creem.state.products).toHaveLength(7);
  });

  it("bare --adopt with --create-new-unmatched adopts single matches and creates new only for the rest", async () => {
    const { creem, h } = setup({
      state: {
        products: [
          productJson("prod_1", { name: "eng2012-Ebook" }),
          productJson("prod_2", { name: "eng2012-Donation" }),
          productJson("prod_3", { name: "eng2012-Donation" }),
        ],
      },
    });
    const r = await h.run(["--json", ...base, "--yes", "--adopt", "--create-new-unmatched"]);
    expect(r.code, r.stderr).toBe(0);
    const proposals = JSON.parse(r.stdout).proposals;
    expect(proposals.find((p: any) => p.key === ID.priceEbook)).toMatchObject({
      decision: "accepted",
      creem_id: "prod_1",
    });
    expect(proposals.find((p: any) => p.key === ID.priceDonation)).toMatchObject({
      decision: "declined",
    });
    expect(creem.state.products.find((p) => p.id === "prod_1")?.external_id).toBe(ID.priceEbook);
    expect(creem.state.products.filter((p) => p.external_id === ID.priceEbook)).toHaveLength(1);
    expect(creem.state.products.find((p) => p.id === "prod_2")?.external_id).toBeNull();
    expect(creem.state.products.find((p) => p.id === "prod_3")?.external_id).toBeNull();
    expect(creem.state.products.filter((p) => p.external_id === ID.priceDonation)).toHaveLength(1);
  });

  it("bare --adopt moves the key of a migrated price whose lookup key changed, without a second product", async () => {
    const docs = stripeDocs();
    docs.prices.data.find((price) => price.id === ID.priceDonation)!.lookup_key =
      "eng2012_donation";
    const { creem, h } = setup({
      docs,
      state: {
        products: [
          productJson("prod_1", {
            name: "eng2012-Donation",
            external_id: ID.priceDonation,
            metadata: { stripe_price_id: ID.priceDonation },
          }),
        ],
      },
    });
    const r = await h.run(["--json", ...base, "--yes", "--adopt"]);
    expect(r.code, r.stderr).toBe(0);
    expect(creem.state.products.find((p) => p.id === "prod_1")?.external_id).toBe(
      "eng2012_donation",
    );
    expect(creem.state.products.filter((p) => p.name === "eng2012-Donation")).toHaveLength(1);
    // The key move names Creem's changes of the PATCH besides the key.
    const moved = (JSON.parse(r.stdout) as MigrationPlan["report"]).items.find(
      (i) => i.key === "eng2012_donation",
    )!;
    expect(moved.changes[0]).toBe("external_id");
    expect(moved.changes).toEqual(expect.arrayContaining(["description", "price", "metadata"]));
  });

  for (const archived of [false, true])
    it(`keeps the key on its product when Stripe transfers a lookup key to a new price (old price ${archived ? "archived, --include-archived" : "active"})`, async () => {
      // Stripe's price change: new price B takes the lookup key of old price A.
      const docs = stripeDocs();
      const a = docs.prices.data.find((price) => price.id === ID.priceEbook)!;
      a.active = !archived;
      docs.prices.data.push({
        ...structuredClone(a),
        id: "price_eng2012_ebook_b",
        active: true,
        unit_amount: 1200,
        lookup_key: "eng2012_ebook",
      });
      const { creem, h } = setup({
        docs,
        state: {
          products: [
            productJson("prod_1", {
              name: "eng2012-Ebook",
              price: 900,
              external_id: "eng2012_ebook",
              metadata: { stripe_price_id: ID.priceEbook },
            }),
          ],
        },
      });
      const flags = archived ? ["--include-archived"] : [];
      const r = await h.run(["--json", ...base, ...flags, "--yes", "--adopt"]);
      expect(r.code, r.stderr).toBe(0);
      expect(JSON.parse(r.stdout).proposals).toEqual([]);
      const keyed = creem.state.products.filter((p) => p.external_id === "eng2012_ebook");
      expect(keyed.map((p) => p.id)).toEqual(["prod_1"]);
      expect(keyed[0]).toMatchObject({
        status: "active",
        price: 1200,
        metadata: expect.objectContaining({ stripe_price_id: "price_eng2012_ebook_b" }),
      });
      const old = creem.state.products.filter((p) => p.external_id === ID.priceEbook);
      expect(old).toHaveLength(1);
      expect(old[0].id).not.toBe("prod_1");
      expect(old[0].status).toBe(archived ? "archived" : "active");
    });

  it("still moves the key to the old price when Stripe transferred it to a price the CLI skips", async () => {
    // B takes A's lookup key but is skipped (GBP): only A writes, so its product keeps one key.
    const docs = stripeDocs();
    const a = docs.prices.data.find((price) => price.id === ID.priceEbook)!;
    docs.prices.data.push({
      ...structuredClone(a),
      id: "price_eng2012_ebook_gbp",
      active: true,
      currency: "gbp",
      unit_amount: 1200,
      lookup_key: "eng2012_ebook",
    });
    const { creem, h } = setup({
      docs,
      state: {
        products: [
          productJson("prod_1", {
            name: "eng2012-Ebook",
            price: 900,
            external_id: "eng2012_ebook",
            metadata: { stripe_price_id: ID.priceEbook },
          }),
        ],
      },
    });
    const r = await h.run(["--json", ...base, "--yes", "--adopt"]);
    expect(r.code, r.stderr).toBe(0);
    const forA = creem.state.products.filter(
      (p) => p.external_id === ID.priceEbook || p.metadata?.stripe_price_id === ID.priceEbook,
    );
    expect(forA.map((p) => p.id)).toEqual(["prod_1"]);
    expect(forA[0].external_id).toBe(ID.priceEbook);
  });

  it("asks per proposal in a terminal, and never adopts without a yes", async () => {
    const asked: string[] = [];
    const { creem, h } = setup({
      isTTY: true,
      state: { products: [productJson("prod_1", { name: "eng2012-Ebook" })] },
      confirm: async (message) => {
        asked.push(message);
        return message.startsWith("TEST: Write");
      },
    });
    const r = await h.run(base);
    expect(r.code, r.stderr).toBe(0);
    expect(asked[0]).toContain("Adopt Creem product prod_1");
    expect(creem.state.products.find((p) => p.id === "prod_1")?.external_id).toBeNull();
  });

  it("--dry-run prints the plan and writes nothing", async () => {
    const { creem, h } = setup();
    const r = await h.run([...base, "--dry-run"]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain("Plan: Stripe");
    expect(r.stdout).toContain("Meters");
    expect(r.stdout).toContain("Dry run");
    expect(creem.writes()).toEqual([]);
  });

  it("exits 3 when Stripe refuses the key", async () => {
    const { h, stripe } = setup();
    stripe.fail("/v1/account", 401, {
      error: {
        type: "invalid_request_error",
        message: "Invalid API Key provided: rk_test_****0000",
      },
    });
    const r = await h.run(["--json", ...base]);
    expect(r.code).toBe(3);
    expect(r.stderr).not.toContain(STRIPE_KEY);
    expect(r.stderr).not.toMatch(/\b(rk|sk)_(live|test)_/);
  });

  for (const [status, exitCode] of [
    [400, 4],
    [500, 4],
  ] as const)
    it(`prints a Stripe HTTP ${status} on the account read without any key, and exits ${exitCode}`, async () => {
      const { h, creem, stripe } = setup();
      stripe.fail("/v1/account", status, {
        error: {
          type: status === 400 ? "invalid_request_error" : "api_error",
          message: `Request with key rk_live_51Ab…***…1234 (${STRIPE_KEY}) failed.`,
        },
      });
      const json = await h.run(["--json", ...base, "--yes"]);
      const plain = await h.run([...base, "--yes"]);
      for (const r of [json, plain]) {
        expect(r.code, r.stderr).toBe(exitCode);
        expect(r.stderr).toContain("failed");
        expect(r.stdout + r.stderr).not.toMatch(/\b(rk|sk)_(live|test)_/);
      }
      expect(JSON.parse(json.stderr).error.message).toContain("[REDACTED]");
      expect(creem.writes()).toEqual([]);
    }, 30_000);

  it("exits 5 when the connection to Stripe drops in the middle of the read", async () => {
    const { h, creem, stripe } = setup();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/v1/prices")) throw new TypeError("fetch failed");
      return stripe.fetcher(input, init);
    });
    const r = await h.run(["--json", ...base, "--yes"]);
    expect(r.code, r.stderr).toBe(5);
    expect(creem.writes()).toEqual([]);
  }, 30_000);

  it("refuses to write when a Stripe list could not be read (exit 4)", async () => {
    const { h, creem, stripe } = setup();
    stripe.fail("/v1/billing/meters", 403, {
      error: {
        type: "invalid_request_error",
        message: "The provided key does not have the required permissions.",
      },
    });
    const r = await h.run(["--json", ...base, "--yes"]);
    expect(r.code).toBe(4);
    expect(JSON.parse(r.stdout).fetch_failures).toEqual([
      { kind: "meters", message: expect.stringContaining("permissions") },
    ]);
    expect(creem.writes()).toEqual([]);
  });

  it("prints a fetch failure without the key, in the report and in the text plan", async () => {
    const { h, stripe } = setup();
    stripe.fail("/v1/prices", 403, {
      error: {
        type: "invalid_request_error",
        message: `The provided key '${STRIPE_KEY}' does not have the required permissions.`,
      },
    });
    const json = await h.run(["--json", ...base]);
    expect(json.code).toBe(4);
    const plain = await h.run([...base, "--dry-run"]);
    expect(plain.code).toBe(4);
    for (const out of [json.stdout + json.stderr, plain.stdout + plain.stderr]) {
      expect(out).toContain("permissions");
      expect(out).not.toContain(STRIPE_KEY);
      expect(out).not.toMatch(/\b(rk|sk)_(live|test)_/);
    }
  });

  it("stops before any write on a key collision (exit 8), and says the item failed, not that Creem refused it", async () => {
    const docs = stripeDocs();
    docs.prices.data.find((price) => price.id === ID.priceEbook)!.lookup_key = ID.priceSeats;
    const { creem, h } = setup({ docs });
    const r = await h.run([...base, "--yes"]);
    expect(r.code).toBe(8);
    expect(r.stdout).toMatch(new RegExp(`${ID.priceSeats} .* FAILED`));
    expect(r.stdout).not.toContain("REFUSED by Creem");
    expect(r.stderr).not.toContain("Creem's check refused");
    expect(r.stderr).toContain(ID.priceSeats);
    expect(creem.writes()).toEqual([]);
  });

  it("is listed in creem migrate --help, and says customers are not migrated", async () => {
    const { h } = setup();
    const help = (await h.run(["migrate", "--help"])).stdout;
    expect(help).toContain("creem migrate stripe");
    expect(help).toMatch(/Migrate .*product groups and discounts from Stripe/);
    const own = (await h.run(["migrate", "stripe", "--help"])).stdout;
    expect(own).toMatch(/Billing\s+Meters,\s+Coupons\s+and\s+Promotion\s+Codes/);
    const r = await h.run([...base, "--dry-run"]);
    expect(r.stdout).toMatch(/customers.*not migrated/i);
  });
});

// ---- v2 (ENG-2404): product groups and discounts

/** Before every promotion code and coupon of the fixtures expires. */
const NOW = new Date("2026-12-01T00:00:00.000Z");
const planV2 = (
  catalog: CreemCatalog = emptyCatalog,
  options: Parameters<typeof fromStripe>[2] = {},
  docs = stripeDocs(),
) => plan(catalog, { now: NOW, ...options }, docs);
const groupBody = (p: MigrationPlan, key: string) => {
  const r = request(p, key, "upsert_product_group");
  return r?.type === "upsert_product_group" ? r.request.createProductGroupRequestEntity : undefined;
};
const discountBody = (p: MigrationPlan, key: string) => {
  const r = request(p, key, "upsert_discount");
  return r?.type === "upsert_discount" ? r.request.createDiscountRequestEntity : undefined;
};
/** A price of the fixtures with other fields (hand-written variants of recorded objects). */
const priceLike = (docs: ReturnType<typeof stripeDocs>, from: string, fields: Json) => ({
  ...structuredClone(docs.prices.data.find((p) => p.id === from)!),
  ...fields,
});
const couponLike = (docs: ReturnType<typeof stripeDocs>, from: string, fields: Json) => ({
  ...structuredClone(docs.coupons.data.find((c) => c.id === from)!),
  ...fields,
});
const promoLike = (docs: ReturnType<typeof stripeDocs>, from: string, fields: Json) => ({
  ...structuredClone(docs.promotionCodes.data.find((p) => p.id === from)!),
  ...fields,
});
const discountJson = (id: string, fields: Json = {}) => ({
  id,
  object: "discount",
  mode: "test",
  status: "active",
  name: id,
  code: id.toUpperCase(),
  type: "percentage",
  percentage: 20,
  duration: "once",
  applies_to_products: [],
  redeem_count: 0,
  external_id: null,
  ...fields,
});
/** The migrated products of the fixtures, by currency. */
const USD_KEYS = [ID.priceProMonthly, "eng2012_pro_yearly", ID.priceUsageBase, ID.priceDonation];
const EUR_KEYS = [ID.priceEbook, ID.priceWeekly];

describe("Stripe source v2: coupons and promotion codes", () => {
  it("reads coupons with applies_to, and every promotion code, active or not", async () => {
    const { objects, failures, stripe } = await stripeObjects();
    expect(failures).toEqual([]);
    expect(objects.coupons.map((c) => c.id).sort()).toEqual(
      [
        ID.couponLaunch,
        ID.couponFiveOff,
        ID.couponProOnly,
        ID.couponUsage,
        ID.couponFirst,
        ID.couponGbp,
      ].sort(),
    );
    expect(objects.coupons.find((c) => c.id === ID.couponUsage)?.applies_to).toEqual({
      products: [ID.productUsage],
    });
    expect(objects.promotionCodes.map((p) => p.id)).toContain(ID.promoOld);
    expect(objects.promotionCodes).toHaveLength(6);
    const query = (path: string) =>
      new URL(stripe.requests.find((r) => new URL(r.url).pathname === path)!.url).searchParams;
    expect(query("/v1/coupons").getAll("expand[0]")).toEqual(["data.applies_to"]);
    expect(query("/v1/promotion_codes").get("active")).toBeNull();
  });

  it("reports a refused coupon or promotion code read as a fetch failure", async () => {
    const stripe = stripeFetch();
    const denied = {
      error: { type: "invalid_request_error", message: "The key may not read this." },
    };
    stripe.fail("/v1/coupons", 403, denied);
    stripe.fail("/v1/promotion_codes", 403, denied);
    const read = await fetchStripeCatalog(stripeClient(STRIPE_KEY, { fetch: stripe.fetcher }));
    expect(read.failures.map((f) => f.kind)).toEqual(["coupons", "promotion_codes"]);
  });
});

describe("fromStripe v2: product groups", () => {
  it("groups the monthly and yearly prices of a product, keyed by the product id, shortest period first", async () => {
    const p = await planV2();
    expect(groupBody(p, ID.productPro)).toEqual({
      externalId: ID.productPro,
      name: "eng2012-Pro",
      upgradesEnabled: true,
      products: [{ externalId: ID.priceProMonthly }, { externalId: "eng2012_pro_yearly" }],
    });
    expect(item(p, ID.productPro, "product_group")).toMatchObject({
      kind: "product_group",
      action: "create",
      status: "pending",
      source: { type: "product", id: ID.productPro },
      members: [ID.priceProMonthly, "eng2012_pro_yearly"],
    });
  });

  it("groups no product with fewer than two migrated recurring prices", async () => {
    const p = await planV2();
    // Usage plan: its metered price is skipped. Cycles: its 400-day price is skipped.
    expect(p.report.items.filter((i) => i.kind === "product_group").map((i) => i.key)).toEqual([
      ID.productPro,
    ]);
  });

  it("leaves one-time prices out: a product with a one-time and a recurring price is no group", async () => {
    const docs = stripeDocs();
    docs.prices.data.push(
      priceLike(docs, ID.priceEbook, {
        id: "price_ebook_monthly",
        type: "recurring",
        recurring: { interval: "month", interval_count: 1, usage_type: "licensed", meter: null },
      }),
      priceLike(docs, ID.priceEbook, { id: "price_pro_lifetime", product: ID.productPro }),
    );
    const p = await planV2(emptyCatalog, {}, docs);
    expect(p.report.items.filter((i) => i.kind === "product_group").map((i) => i.key)).toEqual([
      ID.productPro,
    ]);
    expect(item(p, ID.productPro, "product_group").members).toEqual([
      ID.priceProMonthly,
      "eng2012_pro_yearly",
    ]);
  });

  it("orders members the same in every run: by period, then price, then key", async () => {
    const docs = stripeDocs();
    const month = { interval: "month", interval_count: 1, usage_type: "licensed", meter: null };
    docs.prices.data.push(
      priceLike(docs, ID.priceProMonthly, { id: "price_b", lookup_key: null, unit_amount: 1900 }),
      priceLike(docs, ID.priceProMonthly, { id: "price_a", lookup_key: null, unit_amount: 1900 }),
      priceLike(docs, ID.priceProMonthly, {
        id: "price_q",
        lookup_key: null,
        recurring: { ...month, interval_count: 3 },
      }),
    );
    const members = (await planV2(emptyCatalog, {}, docs)).report.items.find(
      (i) => i.key === ID.productPro,
    )!.members;
    expect(members).toEqual([
      "price_a",
      "price_b",
      ID.priceProMonthly,
      "price_q",
      "eng2012_pro_yearly",
    ]);
    docs.prices.data.reverse();
    expect(
      (await planV2(emptyCatalog, {}, docs)).report.items.find((i) => i.key === ID.productPro)!
        .members,
    ).toEqual(members);
  });

  it("leaves archived prices out of the group with --include-archived", async () => {
    const p = await planV2(emptyCatalog, { includeArchived: true });
    expect(item(p, ID.productPro, "product_group").members).toEqual([
      ID.priceProMonthly,
      "eng2012_pro_yearly",
    ]);
  });

  it("updates the group with the key, keeping the merchant's other members after the migrated ones", async () => {
    const catalog = await catalogOf({
      products: [productJson("prod_own", { name: "Own add-on" })],
      productGroups: [
        productGroupJson("pgrp_1", {
          name: "Pro (old name)",
          external_id: ID.productPro,
          products: [{ id: "prod_own", external_id: null }],
        }),
      ],
    });
    const p = await planV2(catalog);
    expect(item(p, ID.productPro, "product_group")).toMatchObject({
      action: "update",
      creem_id: "pgrp_1",
    });
    expect(groupBody(p, ID.productPro)?.products).toEqual([
      { externalId: ID.priceProMonthly },
      { externalId: "eng2012_pro_yearly" },
      { id: "prod_own" },
    ]);
    expect(groupBody(p, ID.productPro)?.name).toBe("eng2012-Pro");
  });

  it("proposes an unkeyed group with the same name, and adopts it with a group PATCH after the products", async () => {
    const catalog = await catalogOf({
      productGroups: [productGroupJson("pgrp_1", { name: "ENG2012-pro" })],
    });
    const pending = await planV2(catalog);
    expect(pending.report.proposals).toEqual([
      expect.objectContaining({
        id: `adopt:${ID.productPro}`,
        kind: "product_group",
        candidates: [expect.objectContaining({ creem_id: "pgrp_1" })],
        decision: "pending",
      }),
    ]);
    expect(item(pending, ID.productPro, "product_group")).toMatchObject({
      action: "skip",
      creem_id: "pgrp_1",
      reason: { code: "adoption_unconfirmed" },
    });

    const p = await planV2(catalog, { adoption: { [`adopt:${ID.productPro}`]: "pgrp_1" } });
    const adopt = p.requests.findIndex((r) => r.type === "adopt_product_group");
    expect(p.requests[adopt]).toEqual({
      type: "adopt_product_group",
      key: ID.productPro,
      request: {
        id: "pgrp_1",
        updateProductGroupRequestEntity: {
          externalId: ID.productPro,
          name: "eng2012-Pro",
          upgradesEnabled: true,
          products: [{ externalId: ID.priceProMonthly }, { externalId: "eng2012_pro_yearly" }],
        },
      },
    });
    expect(p.requests.findLastIndex((r) => r.type === "upsert_product")).toBeLessThan(adopt);
    expect(item(p, ID.productPro, "product_group")).toMatchObject({ adopted_from: "pgrp_1" });
  });

  it("reports a keyed group whose Stripe product no longer has two migrated recurring prices, and leaves it", async () => {
    const catalog = await catalogOf({
      productGroups: [productGroupJson("pgrp_9", { name: "Usage", external_id: ID.productUsage })],
    });
    const p = await planV2(catalog);
    expect(item(p, ID.productUsage, "product_group")).toMatchObject({
      action: "skip",
      creem_id: "pgrp_9",
      reason: { code: "group_not_needed" },
      warnings: [{ code: "orphaned" }],
    });
    expect(p.requests.filter((r) => r.key === ID.productUsage)).toEqual([]);
  });
});

describe("fromStripe v2: discounts", () => {
  it("makes one discount per active promotion code, keyed by its id, with its code", async () => {
    const p = await planV2();
    for (const [promo, code] of [
      [ID.promoLaunch, "ENG2012LAUNCH"],
      [ID.promoFriends, "ENG2012FRIENDS"],
    ]) {
      expect(discountBody(p, promo)).toEqual({
        externalId: promo,
        name: "eng2012 Launch 20%",
        code,
        type: "percentage",
        percentage: 20,
        duration: "once",
        appliesToProductExternalIds: [...USD_KEYS, ...EUR_KEYS].sort(),
      });
      expect(item(p, promo, "discount")).toMatchObject({
        action: "create",
        name: code,
        source: { type: "promotion_code", id: promo, coupon_id: ID.couponLaunch },
        warnings: [{ code: "discount_applies_to_all" }],
      });
    }
    expect(p.requests.some((r) => r.key === ID.couponLaunch)).toBe(false);
  });

  it("makes one discount without a code for a coupon without promotion codes, keyed by the coupon id", async () => {
    const p = await planV2();
    expect(discountBody(p, ID.couponProOnly)).toEqual({
      externalId: ID.couponProOnly,
      name: "eng2012 Pro only",
      type: "percentage",
      percentage: 10,
      duration: "forever",
      appliesToProductExternalIds: [ID.priceProMonthly, "eng2012_pro_yearly"].sort(),
    });
    expect(item(p, ID.couponProOnly, "discount")).toMatchObject({
      source: { type: "coupon", id: ID.couponProOnly },
      warnings: [{ code: "discount_code_generated" }],
    });
  });

  it("applies a fixed discount to the products in its currency only", async () => {
    const p = await planV2();
    expect(discountBody(p, ID.couponFiveOff)).toMatchObject({
      type: "fixed",
      amount: 500,
      currency: "USD",
      duration: "repeating",
      durationInMonths: 3,
      // 3 months are 1 yearly cycle, 3 monthly: see "a repeating discount in billing cycles".
      appliesToProductExternalIds: USD_KEYS.filter((k) => k !== "eng2012_pro_yearly").sort(),
    });
    const warning = item(p, ID.couponFiveOff, "discount").warnings.find(
      (w) => w.code === "discount_currency_mismatch",
    );
    for (const key of EUR_KEYS) expect(warning?.message).toContain(key);
    expect(
      item(p, ID.couponFiveOff, "discount").warnings.find(
        (w) => w.code === "discount_applies_to_all",
      )?.message,
    ).toContain(`the ${USD_KEYS.length - 1} migrated products`);
  });

  it("maps applies_to to the keys of the product's migrated prices, warns about a skipped price, and takes the earlier expiry and the lower limit", async () => {
    const p = await planV2();
    expect(discountBody(p, ID.promoUsage)).toEqual({
      externalId: ID.promoUsage,
      name: "eng2404 Usage 15%",
      code: "ENG2404USAGE",
      type: "percentage",
      percentage: 15,
      duration: "repeating",
      durationInMonths: 6,
      maxRedemptions: 10,
      expiryDate: new Date("2027-06-30T00:00:00.000Z"),
      appliesToProductExternalIds: [ID.priceUsageBase],
    });
    const usage = item(p, ID.promoUsage, "discount");
    // And `shared_redemption_limit`: ENG2404SHARE has the coupon's 50 too.
    expect(usage.warnings.map((w) => w.code)).toEqual([
      "discount_products_partially_migrated",
      "shared_redemption_limit",
    ]);
    expect(usage.warnings[0].message).toContain(ID.priceUsageMetered);
  });

  it("gives every code the coupon-wide limit it shares, with a warning", async () => {
    const p = await planV2();
    expect(discountBody(p, ID.promoShare)).toMatchObject({
      maxRedemptions: 50,
      expiryDate: new Date("2027-12-31T00:00:00.000Z"),
    });
    expect(item(p, ID.promoShare, "discount").warnings.map((w) => w.code)).toContain(
      "shared_redemption_limit",
    );
  });

  it("carries over only the redemptions left in Stripe", async () => {
    const docs = stripeDocs();
    docs.coupons.data = [
      couponLike(docs, ID.couponUsage, { times_redeemed: 45 }),
      couponLike(docs, ID.couponProOnly, { max_redemptions: 5, times_redeemed: 5, valid: false }),
    ];
    docs.promotionCodes.data = [promoLike(docs, ID.promoUsage, { times_redeemed: 8 })];
    const p = await planV2(emptyCatalog, {}, docs);
    expect(discountBody(p, ID.promoUsage)?.maxRedemptions).toBe(2);
    expect(item(p, ID.couponProOnly, "discount").reason?.code).toBe("coupon_invalid");
  });

  it("skips an inactive promotion code, one with restrictions, a GBP coupon and an unusable coupon id", async () => {
    const docs = stripeDocs();
    docs.coupons.data.push(
      couponLike(docs, ID.couponProOnly, { id: "SUMMER SALE!", name: "Summer" }),
      couponLike(docs, ID.couponFirst, { id: "MIN50", name: "Minimum 50" }),
    );
    docs.promotionCodes.data.push(
      promoLike(docs, ID.promoFirst, {
        id: "promo_min",
        code: "MIN50",
        promotion: { type: "coupon", coupon: "MIN50" },
        restrictions: {
          first_time_transaction: false,
          minimum_amount: 5000,
          minimum_amount_currency: "usd",
        },
      }),
      promoLike(docs, ID.promoFirst, {
        id: "promo_vip",
        code: "VIP",
        customer: "cus_fixture",
        restrictions: {
          first_time_transaction: false,
          minimum_amount: null,
          minimum_amount_currency: null,
        },
      }),
    );
    const p = await planV2(emptyCatalog, {}, docs);
    const reason = (key: string) => item(p, key, "discount").reason?.code;
    expect(reason(ID.promoOld)).toBe("inactive");
    expect(reason(ID.promoFirst)).toBe("restrictions_unsupported");
    expect(item(p, ID.promoFirst, "discount").reason?.message).toContain("first-time");
    expect(reason("promo_min")).toBe("restrictions_unsupported");
    expect(reason("promo_vip")).toBe("restrictions_unsupported");
    expect(reason(ID.couponGbp)).toBe("currency_unsupported");
    expect(p.report.items.find((i) => i.source.id === "SUMMER SALE!")).toMatchObject({
      kind: "discount",
      action: "skip",
      reason: { code: "key_unusable" },
    });
    expect(p.requests.filter((r) => r.type === "upsert_discount").map((r) => r.key)).toEqual(
      expect.not.arrayContaining([ID.promoOld, ID.promoFirst, "promo_min", "promo_vip"]),
    );
  });

  it("skips a discount none of whose products is migrated", async () => {
    const docs = stripeDocs();
    docs.coupons.data = [
      couponLike(docs, ID.couponProOnly, { applies_to: { products: [ID.productUk] } }),
    ];
    docs.promotionCodes.data = [];
    const p = await planV2(emptyCatalog, {}, docs);
    expect(item(p, ID.couponProOnly, "discount").reason?.code).toBe("no_migrated_products");
  });

  it("makes 100% off forever repeating for 1200 billing cycles, as Creem asks", async () => {
    const docs = stripeDocs();
    docs.coupons.data = [couponLike(docs, ID.couponProOnly, { percent_off: 100 })];
    docs.promotionCodes.data = [];
    const p = await planV2(emptyCatalog, {}, docs);
    expect(discountBody(p, ID.couponProOnly)).toMatchObject({
      duration: "repeating",
      durationInMonths: 1200,
    });
    expect(item(p, ID.couponProOnly, "discount").warnings.map((w) => w.code)).toContain(
      "discount_forever_repeating",
    );
  });

  it("skips an expired promotion code", async () => {
    const p = await planV2(emptyCatalog, { now: new Date("2027-07-01T00:00:00.000Z") });
    expect(item(p, ID.promoUsage, "discount").reason?.code).toBe("discount_expired");
    expect(item(p, ID.promoShare, "discount").action).toBe("create");
  });

  it("proposes an unkeyed Creem discount with the same code, and adopts it with a discount PATCH", async () => {
    const catalog = await catalogOf({
      discounts: [discountJson("disc_1", { code: "eng2012launch" })],
    });
    const pending = await planV2(catalog);
    expect(pending.report.proposals).toEqual([
      expect.objectContaining({
        id: `adopt:${ID.promoLaunch}`,
        kind: "discount",
        candidates: [expect.objectContaining({ creem_id: "disc_1" })],
      }),
    ]);
    const p = await planV2(catalog, { adoption: { [`adopt:${ID.promoLaunch}`]: "disc_1" } });
    expect(request(p, ID.promoLaunch)).toMatchObject({
      type: "adopt_discount",
      request: {
        id: "disc_1",
        updateDiscountRequestEntity: { externalId: ID.promoLaunch, percentage: 20 },
      },
    });
  });

  it("sends a code another key holds, so Creem's check answers discount_code_taken", async () => {
    const catalog = await catalogOf({
      discounts: [discountJson("disc_1", { code: "ENG2012LAUNCH", external_id: "other" })],
    });
    const p = await planV2(catalog);
    expect(p.report.proposals).toEqual([]);
    expect(request(p, ID.promoLaunch, "upsert_discount")).toBeDefined();
  });

  it("reports a keyed discount whose promotion code Stripe no longer has, and leaves it", async () => {
    const catalog = await catalogOf({
      discounts: [discountJson("disc_9", { code: "GONE", external_id: "promo_gone" })],
    });
    const p = await planV2(catalog);
    expect(item(p, "promo_gone", "discount")).toMatchObject({
      action: "skip",
      creem_id: "disc_9",
      reason: { code: "promotion_code_not_found" },
      warnings: [{ code: "orphaned" }],
    });
  });

  it("orders the writes: adoptions, meters, products, product groups, discounts", async () => {
    const catalog = await catalogOf({
      products: [productJson("prod_1", { name: "eng2012-Ebook" })],
    });
    const p = await planV2(catalog, { adoption: { [`adopt:${ID.priceEbook}`]: "prod_1" } });
    const order = ["adopt_product", "upsert_meter", "upsert_product", "upsert_product_group"];
    const rank = (t: string) => (t.endsWith("discount") ? 4 : order.indexOf(t));
    const ranks = p.requests.map((r) => rank(r.type));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(ranks)).toEqual(new Set([0, 1, 2, 3, 4]));
  });

  it("puts every fetched coupon and promotion code in an item or in not_migrated", async () => {
    const { objects } = await stripeObjects();
    const p = fromStripe(objects, emptyCatalog, { now: NOW });
    const sources = new Set(
      p.report.items.flatMap((i) => [i.source.id, (i.source as { coupon_id?: string }).coupon_id]),
    );
    for (const o of [...objects.coupons, ...objects.promotionCodes])
      expect(sources.has(o.id), o.id).toBe(true);
    expect(p.report.not_migrated.map((n) => n.kind)).not.toContain("coupons");
  });
});

describe("creem migrate stripe v2", () => {
  const base = ["migrate", "stripe", "--stripe-key", STRIPE_KEY];
  function setup(state?: Partial<CreemState>) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const stripe = stripeFetch();
    vi.stubGlobal("fetch", stripe.fetcher);
    const creem = fakeCreem(state);
    const h = harness(creem.client, { isTTY: false, confirm: vi.fn(async () => false) });
    return { stripe, creem, h };
  }
  afterEach(() => vi.useRealTimers());

  it("--yes writes groups and discounts after the products, each after its dry run; a second run reports every group and discount unchanged and writes nothing", async () => {
    const { creem, h } = setup();
    const first = await h.run(["--json", ...base, "--yes"]);
    expect(first.code, first.stderr).toBe(0);
    const report = JSON.parse(first.stdout);
    assertReportSchema(report);
    const paths = creem.writes().map((c) => c.path);
    expect(paths.lastIndexOf("/v1/products")).toBeLessThan(paths.indexOf("/v1/product-groups"));
    expect(paths.lastIndexOf("/v1/product-groups")).toBeLessThan(paths.indexOf("/v1/discounts"));
    expect(paths.filter((p) => p === "/v1/product-groups")).toHaveLength(1);
    expect(paths.filter((p) => p === "/v1/discounts")).toHaveLength(6);
    for (const write of creem.writes()) {
      const index = creem.calls.indexOf(write);
      expect(creem.calls[index - 1]).toMatchObject({ path: write.path, dryRun: true });
    }
    const group = creem.state.productGroups[0];
    expect(group).toMatchObject({ external_id: ID.productPro, upgrades_enabled: true });
    const ids = (keys: string[]) =>
      keys.map((k) => creem.state.products.find((p) => p.external_id === k)!.id);
    expect(group.products.map((m: Json) => m.id)).toEqual(
      ids([ID.priceProMonthly, "eng2012_pro_yearly"]),
    );
    const codeless = creem.state.discounts.find((d) => d.external_id === ID.couponProOnly)!;
    expect(
      report.items.find((i: MigrationItem) => i.key === ID.couponProOnly).warnings,
    ).toContainEqual({
      code: "discount_code_generated",
      message: expect.stringContaining(codeless.code),
    });

    const writes = creem.writes().length;
    const second = await h.run(["--json", ...base, "--yes"]);
    expect(second.code, second.stderr).toBe(0);
    const again = JSON.parse(second.stdout);
    for (const i of again.items.filter((i: MigrationItem) =>
      ["product_group", "discount"].includes(i.kind),
    ))
      expect([i.key, i.action]).toEqual([i.key, i.action === "skip" ? "skip" : "unchanged"]);
    expect(again.summary).toMatchObject({ create: 0, update: 0 });
    expect(creem.writes()).toHaveLength(writes);
  });

  it("fails a group whose member is in another group (product_already_grouped), before any write", async () => {
    const { creem, h } = setup();
    await h.run(["--json", ...base, "--yes"]);
    const monthly = creem.state.products.find((p) => p.external_id === ID.priceProMonthly)!;
    creem.state.productGroups = [
      productGroupJson("pgrp_other", {
        name: "Other",
        external_id: "other",
        products: [{ id: monthly.id, external_id: ID.priceProMonthly }],
      }),
    ];
    const writes = creem.writes().length;
    const r = await h.run(["--json", ...base, "--yes"]);
    expect(r.code).toBe(8);
    expect(
      JSON.parse(r.stdout).items.find((i: MigrationItem) => i.key === ID.productPro),
    ).toMatchObject({ status: "failed", error: { code: "product_already_grouped" } });
    expect(creem.writes()).toHaveLength(writes);
  });

  it.each(["discount_code_taken", "discount_redeemed", "discount_managed_by_stripe"])(
    "shows Creem's %s in the dry run and fails the discount with it",
    async (code) => {
      const { creem, h } = setup();
      creem.refuse(ID.promoLaunch, 409, code);
      const r = await h.run(["--json", ...base]);
      expect(r.code).toBe(8);
      expect(
        JSON.parse(r.stdout).items.find((i: MigrationItem) => i.key === ID.promoLaunch),
      ).toMatchObject({ status: "failed", error: { code, status: 409 } });
      expect(creem.writes()).toEqual([]);
    },
  );

  it("refuses to write when the coupons can't be read (exit 4)", async () => {
    const { creem, h, stripe } = setup();
    stripe.fail("/v1/promotion_codes", 403, {
      error: { type: "invalid_request_error", message: "The key may not read promotion codes." },
    });
    const r = await h.run(["--json", ...base, "--yes"]);
    expect(r.code).toBe(4);
    expect(JSON.parse(r.stdout).fetch_failures).toEqual([
      { kind: "promotion_codes", message: expect.stringContaining("promotion codes") },
    ]);
    expect(creem.writes()).toEqual([]);
  });

  it("--adopt gives an unkeyed group with the same name its key with a group PATCH after the products, checked by its dry run", async () => {
    const { creem, h } = setup({
      productGroups: [productGroupJson("pgrp_1", { name: "eng2012-Pro" })],
    });
    const r = await h.run(["--json", ...base, "--yes", "--adopt", `${ID.productPro}=pgrp_1`]);
    expect(r.code, r.stderr).toBe(0);
    const patch = creem.writes().findIndex((c) => c.path === "/v1/product-groups/pgrp_1");
    expect(creem.writes()[patch]).toMatchObject({
      method: "PATCH",
      body: { external_id: ID.productPro, upgrades_enabled: true },
    });
    expect(creem.calls[creem.calls.indexOf(creem.writes()[patch]) - 1]).toMatchObject({
      path: "/v1/product-groups/pgrp_1",
      dryRun: true,
    });
    expect(creem.writes().findLastIndex((c) => c.path === "/v1/products")).toBeLessThan(patch);
    expect(creem.state.productGroups).toHaveLength(1);
    expect(creem.state.productGroups[0]).toMatchObject({
      external_id: ID.productPro,
      products: [{ external_id: ID.priceProMonthly }, { external_id: "eng2012_pro_yearly" }],
    });
    const again = JSON.parse((await h.run(["--json", ...base, "--yes"])).stdout);
    expect(again.items.find((i: MigrationItem) => i.key === ID.productPro).action).toBe(
      "unchanged",
    );
  });

  it("never sends the Stripe key to Creem", async () => {
    const { creem, h } = setup();
    await h.run(["--json", ...base, "--yes"]);
    expect(creem.writes().some((c) => c.path === "/v1/discounts")).toBe(true);
    expect(JSON.stringify(creem.calls)).not.toContain(STRIPE_KEY);
  });
});

// ---- ENG-2404 review round 1

describe("fromStripe v2: a repeating discount in billing cycles", () => {
  const month = { interval: "month", interval_count: 1, usage_type: "licensed", meter: null };
  /** A coupon on eng2012-Pro, repeating for `months`, without promotion codes. */
  const proCoupon = (docs: ReturnType<typeof stripeDocs>, months: number) => {
    docs.coupons.data = [
      couponLike(docs, ID.couponProOnly, { duration: "repeating", duration_in_months: months }),
    ];
    docs.promotionCodes.data = [];
  };
  const codes = (p: MigrationPlan, key: string) =>
    item(p, key, "discount").warnings.map((w) => w.code);

  it("counts the months in each product's billing cycles, and leaves out the products that need another count", async () => {
    const p = await planV2();
    // 3 months: 3 monthly cycles, 1 yearly cycle (the one that starts within them); a one-time price bills once.
    expect(discountBody(p, ID.couponFiveOff)).toMatchObject({
      duration: "repeating",
      durationInMonths: 3,
      appliesToProductExternalIds: [ID.priceProMonthly, ID.priceUsageBase, ID.priceDonation].sort(),
    });
    const narrowed = item(p, ID.couponFiveOff, "discount").warnings.find(
      (w) => w.code === "discount_products_narrowed",
    );
    expect(narrowed?.message).toBe(
      "Creem counts a repeating discount in billing cycles, not months: it lasts 3 billing cycles, the ones that start within Stripe's 3 months on the products it keeps. It doesn't apply to: eng2012_pro_yearly (3 months are 1 billing cycle of 12 months).",
    );
  });

  it("rounds up: 3 months on a yearly price are 1 cycle, 13 months are 2", async () => {
    for (const [months, cycles] of [
      [3, 1],
      [12, 1],
      [13, 2],
    ]) {
      const docs = stripeDocs();
      docs.prices.data = docs.prices.data.filter((p) => p.id !== ID.priceProMonthly);
      proCoupon(docs, months);
      const p = await planV2(emptyCatalog, {}, docs);
      expect(discountBody(p, ID.couponProOnly)).toMatchObject({
        duration: "repeating",
        durationInMonths: cycles,
        appliesToProductExternalIds: ["eng2012_pro_yearly"],
      });
      expect(codes(p, ID.couponProOnly)).not.toContain("discount_products_narrowed");
    }
  });

  it("sends the cycles of a yearly price: 24 months are 2 yearly cycles", async () => {
    const docs = stripeDocs();
    docs.prices.data = docs.prices.data.filter((p) => p.id !== ID.priceProMonthly);
    proCoupon(docs, 24);
    const p = await planV2(emptyCatalog, {}, docs);
    expect(discountBody(p, ID.couponProOnly)).toMatchObject({
      duration: "repeating",
      durationInMonths: 2,
      appliesToProductExternalIds: ["eng2012_pro_yearly"],
    });
    expect(codes(p, ID.couponProOnly)).not.toContain("discount_products_narrowed");
  });

  it("keeps the largest group of products with one cycle count", async () => {
    const docs = stripeDocs();
    docs.prices.data.push(
      priceLike(docs, ID.priceProYearly, { id: "price_y2", lookup_key: null, unit_amount: 29900 }),
    );
    proCoupon(docs, 12);
    const p = await planV2(emptyCatalog, {}, docs);
    expect(discountBody(p, ID.couponProOnly)).toMatchObject({
      durationInMonths: 1,
      appliesToProductExternalIds: ["eng2012_pro_yearly", "price_y2"],
    });
    const narrowed = item(p, ID.couponProOnly, "discount").warnings.find(
      (w) => w.code === "discount_products_narrowed",
    );
    expect(narrowed?.message).toContain("lasts 1 billing cycle,");
    expect(narrowed?.message).not.toContain("1 cycles");
  });

  it("on a tie keeps the monthly products, else the smaller cycle count", async () => {
    const docs = stripeDocs();
    proCoupon(docs, 12);
    const monthly = await planV2(emptyCatalog, {}, docs);
    expect(discountBody(monthly, ID.couponProOnly)).toMatchObject({
      durationInMonths: 12,
      appliesToProductExternalIds: [ID.priceProMonthly],
    });

    docs.prices.data = docs.prices.data.map((p) =>
      p.id === ID.priceProMonthly ? { ...p, recurring: { ...month, interval_count: 3 } } : p,
    );
    const quarterly = await planV2(emptyCatalog, {}, docs);
    expect(discountBody(quarterly, ID.couponProOnly)).toMatchObject({
      durationInMonths: 1,
      appliesToProductExternalIds: ["eng2012_pro_yearly"],
    });
  });

  it("keeps only a one-time product, and says so without cycles of the products it keeps", async () => {
    const docs = stripeDocs();
    docs.coupons.data = [
      couponLike(docs, ID.couponProOnly, {
        duration: "repeating",
        duration_in_months: 3,
        applies_to: { products: [ID.productDonation, ID.productCycles] },
      }),
    ];
    docs.promotionCodes.data = [];
    const p = await planV2(emptyCatalog, {}, docs);
    expect(discountBody(p, ID.couponProOnly)?.appliesToProductExternalIds).toEqual([
      ID.priceDonation,
    ]);
    const message = item(p, ID.couponProOnly, "discount").warnings.find(
      (w) => w.code === "discount_products_narrowed",
    )!.message;
    expect(message).toContain(ID.priceWeekly);
    expect(message).not.toContain("on the products it keeps");
    expect(message).not.toMatch(/lasts \d+/);
  });

  it("skips a repeating discount whose products are all billed in weeks or days", async () => {
    const weekly = stripeDocs();
    weekly.coupons.data = [
      couponLike(weekly, ID.couponProOnly, {
        duration: "repeating",
        duration_in_months: 2,
        applies_to: { products: [ID.productCycles] },
      }),
    ];
    weekly.promotionCodes.data = [];
    expect(
      item(await planV2(emptyCatalog, {}, weekly), ID.couponProOnly, "discount").reason,
    ).toEqual({
      code: "duration_unsupported",
      message:
        "Creem counts a repeating discount in billing cycles, not months, and none of the discount's products is billed in whole months. Create it in Creem with a cycle count.",
    });
  });
});

describe("fromStripe v2: re-running against discounts and groups the CLI wrote", () => {
  const products = [
    productJson("prod_m", { name: "eng2012-Pro - Monthly", external_id: ID.priceProMonthly }),
    productJson("prod_y", { name: "eng2012-Pro - Yearly", external_id: "eng2012_pro_yearly" }),
    productJson("prod_u", { name: "eng2012-Usage plan", external_id: ID.priceUsageBase }),
  ];

  it("keeps the stored products Stripe doesn't apply the discount to, with a warning", async () => {
    const catalog = await catalogOf({
      products,
      discounts: [
        discountJson("disc_u", {
          code: "ENG2404USAGE",
          external_id: ID.promoUsage,
          duration: "repeating",
          duration_in_months: 6,
          percentage: 15,
          applies_to_products: ["prod_u", "prod_m"],
        }),
      ],
    });
    const p = await planV2(catalog);
    const kept = item(p, ID.promoUsage, "discount").warnings.find(
      (w) => w.code === "discount_product_kept",
    );
    // A monthly product gets the same 6 cycles, so it stays.
    expect(kept?.message).toContain(ID.priceProMonthly);
    expect(kept?.message).not.toContain(ID.priceUsageBase);
  });

  it("warns that a keyed discount stays redeemable when its promotion code is inactive in Stripe now", async () => {
    const docs = stripeDocs();
    const catalog = await catalogOf({
      discounts: [discountJson("disc_l", { code: "ENG2012LAUNCH", external_id: ID.promoLaunch })],
    });
    expect(item(await planV2(catalog, {}, docs), ID.promoLaunch, "discount").action).toBe("update");
    docs.promotionCodes.data = docs.promotionCodes.data.map((c) =>
      c.id === ID.promoLaunch ? { ...c, active: false } : c,
    );
    expect(item(await planV2(catalog, {}, docs), ID.promoLaunch, "discount")).toMatchObject({
      action: "skip",
      creem_id: "disc_l",
      reason: { code: "inactive" },
      warnings: [{ code: "orphaned", message: expect.stringContaining("stays active") }],
    });
  });

  it("warns that a keyed discount stays redeemable when its Stripe limit is used up", async () => {
    const docs = stripeDocs();
    docs.promotionCodes.data = docs.promotionCodes.data.map((c) =>
      c.id === ID.promoUsage ? { ...c, times_redeemed: 10 } : c,
    );
    const catalog = await catalogOf({
      discounts: [
        discountJson("disc_u", { code: "ENG2404USAGE", external_id: ID.promoUsage }),
        discountJson("disc_e", {
          code: "ENG2404OLD",
          external_id: ID.promoOld,
          status: "expired",
        }),
      ],
    });
    const p = await planV2(catalog, {}, docs);
    expect(item(p, ID.promoUsage, "discount")).toMatchObject({
      reason: { code: "discount_used_up" },
      warnings: [{ code: "orphaned" }],
    });
    // An expired Creem discount can't be redeemed: nothing to warn about.
    expect(item(p, ID.promoOld, "discount").warnings).toEqual([]);
  });

  it("never sends a redemption limit below what Creem already redeemed", async () => {
    const docs = stripeDocs();
    docs.promotionCodes.data = docs.promotionCodes.data.map((c) =>
      c.id === ID.promoUsage ? { ...c, times_redeemed: 5 } : c,
    );
    const catalog = await catalogOf({
      products,
      discounts: [
        discountJson("disc_u", {
          code: "ENG2404USAGE",
          external_id: ID.promoUsage,
          max_redemptions: 10,
          redeem_count: 8,
          applies_to_products: ["prod_u"],
        }),
      ],
    });
    const p = await planV2(catalog, {}, docs);
    expect(discountBody(p, ID.promoUsage)?.maxRedemptions).toBe(8);
    expect(item(p, ID.promoUsage, "discount").warnings.map((w) => w.code)).toContain(
      "discount_redemptions_exhausted",
    );
  });

  it("removes a former member that is no longer one of the product's grouped prices, and keeps the merchant's", async () => {
    const legacy = productJson("prod_l", {
      name: "eng2012-Pro - Legacy",
      external_id: ID.priceProLegacy,
    });
    const catalog = await catalogOf({
      products: [...products, legacy, productJson("prod_own", { name: "Own add-on" })],
      productGroups: [
        productGroupJson("pgrp_1", {
          name: "eng2012-Pro",
          external_id: ID.productPro,
          products: [
            { id: "prod_m", external_id: ID.priceProMonthly },
            { id: "prod_y", external_id: "eng2012_pro_yearly" },
            { id: "prod_l", external_id: ID.priceProLegacy },
            { id: "prod_own", external_id: null },
          ],
        }),
      ],
    });
    const p = await planV2(catalog, { includeArchived: true });
    expect(groupBody(p, ID.productPro)?.products).toEqual([
      { externalId: ID.priceProMonthly },
      { externalId: "eng2012_pro_yearly" },
      { id: "prod_own" },
    ]);
    const removed = item(p, ID.productPro, "product_group").warnings.find(
      (w) => w.code === "group_product_removed",
    );
    expect(removed?.message).toContain(ID.priceProLegacy);
    expect(removed?.message).not.toContain("prod_own");
  });

  it("reports a keyed coupon discount whose coupon has promotion codes now as orphaned", async () => {
    const catalog = await catalogOf({
      discounts: [discountJson("disc_c", { code: "GEN123", external_id: ID.couponLaunch })],
    });
    const p = await planV2(catalog);
    expect(item(p, ID.couponLaunch, "discount")).toMatchObject({
      action: "skip",
      creem_id: "disc_c",
      source: { type: "coupon", id: ID.couponLaunch },
      reason: { code: "coupon_has_promotion_codes" },
      warnings: [{ code: "orphaned" }],
    });
  });
});

describe("fromStripe v2: review round 1, limits and names", () => {
  it("warns about a shared coupon limit when the codes' limits add up to more than it, and only then", async () => {
    // ENG2404USAGE has 10, ENG2404SHARE the coupon's 50: 60 > 50.
    const p = await planV2();
    for (const key of [ID.promoUsage, ID.promoShare])
      expect(item(p, key, "discount").warnings.map((w) => w.code)).toContain(
        "shared_redemption_limit",
      );
    const docs = stripeDocs();
    docs.promotionCodes.data = docs.promotionCodes.data.map((c) =>
      c.id === ID.promoShare ? { ...c, max_redemptions: 20 } : c,
    );
    const within = await planV2(emptyCatalog, {}, docs);
    for (const key of [ID.promoUsage, ID.promoShare])
      expect(item(within, key, "discount").warnings.map((w) => w.code)).not.toContain(
        "shared_redemption_limit",
      );
  });

  it("skips a group whose name is shorter than Creem takes, and still migrates its products", async () => {
    const docs = stripeDocs();
    docs.products.data = docs.products.data.map((p) =>
      p.id === ID.productPro ? { ...p, name: "Pr" } : p,
    );
    const p = await planV2(emptyCatalog, {}, docs);
    expect(item(p, ID.productPro, "product_group")).toMatchObject({
      action: "skip",
      reason: { code: "group_name_too_short" },
    });
    expect(p.requests.filter((r) => r.key === ID.productPro)).toEqual([]);
    expect(productBody(p, ID.priceProMonthly)).toBeDefined();
  });
});

describe("creem migrate stripe v2: review round 1", () => {
  it("names Creem's code of an existing codeless discount on a re-run, not as generated", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    try {
      const docs = stripeDocs();
      vi.stubGlobal("fetch", stripeFetch(docs).fetcher);
      const creem = fakeCreem();
      const h = harness(creem.client, { isTTY: false, confirm: vi.fn(async () => false) });
      const base = ["--json", "migrate", "stripe", "--stripe-key", STRIPE_KEY, "--yes"];
      expect((await h.run(base)).code).toBe(0);
      // Renamed in Stripe, so the second run updates the discount.
      docs.coupons.data = docs.coupons.data.map((c) =>
        c.id === ID.couponProOnly ? { ...c, name: "eng2012 Pro only, renamed" } : c,
      );
      const second = await h.run(base);
      expect(second.code, second.stderr).toBe(0);
      const again = JSON.parse(second.stdout);
      expect(again.items.find((i: MigrationItem) => i.key === ID.couponProOnly).action).toBe(
        "update",
      );
      const warning = again.items
        .find((i: MigrationItem) => i.key === ID.couponProOnly)
        .warnings.find((w: { code: string }) => w.code === "discount_code_generated");
      expect(warning.message).toMatch(/^The coupon has no promotion code; Creem's code is /);
    } finally {
      vi.useRealTimers();
    }
  });

  it("plans with the run's shared time", async () => {
    vi.stubGlobal("fetch", stripeFetch().fetcher);
    const { stripeSource } = await import("../src/commands/migrate-stripe");
    const read = await stripeSource.read({
      context: { secrets: new Set<string>() },
      options: { stripeKey: STRIPE_KEY, json: true },
      print: () => {},
      downloadDir: "",
    } as unknown as Parameters<typeof stripeSource.read>[0]);
    const p = read.plan(emptyCatalog, {}, new Date("2027-07-01T00:00:00.000Z"));
    expect(item(p, ID.promoUsage, "discount").reason?.code).toBe("discount_expired");
  });
});

/** Plans the docs against the fake store, checks the plan and, unless refused (or forced), runs it. */
async function migrate(
  creem: ReturnType<typeof fakeCreem>,
  docs: Docs,
  force = false,
  options: Parameters<typeof fromStripe>[2] = {},
) {
  const planned = await planV2(await catalogOf(creem.state), options, docs);
  const checked = await checkMigration(creem.client, planned);
  if (checked.report.items.some((i) => i.status === "failed") && !force)
    return { planned, checked, report: undefined };
  const report = await executeMigration(creem.client, checked, { files: {}, delayMs: 0, force });
  return { planned, checked, report };
}
type Docs = ReturnType<typeof stripeDocs>;
/** The fixtures with eng2012 Pro only repeating for `months` months on the given Stripe products. */
const repeating = (months: number, products: string[], change?: (d: Docs) => void) => {
  const docs = stripeDocs();
  change?.(docs);
  docs.coupons.data = docs.coupons.data.map((c) =>
    c.id === ID.couponProOnly
      ? { ...c, duration: "repeating", duration_in_months: months, applies_to: { products } }
      : c,
  );
  return docs;
};
const withoutMonthly = (d: Docs) => {
  d.prices.data = d.prices.data.filter((p) => p.id !== ID.priceProMonthly);
};
const stored = (creem: ReturnType<typeof fakeCreem>) =>
  creem.state.discounts.find((d) => d.external_id === ID.couponProOnly)!;
const keysOn = (creem: ReturnType<typeof fakeCreem>) =>
  stored(creem).applies_to_products.map(
    (id: string) => creem.state.products.find((p) => p.id === id)!.external_id,
  );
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

describe("creem migrate stripe v2: review round 2, repeating discounts and stale members", () => {
  it("doesn't write the discount when the products of the group it keeps fail to create", async () => {
    const creem = fakeCreem();
    // Run 1: on the yearly price only, 1 cycle.
    await migrate(creem, repeating(12, [ID.productPro], withoutMonthly));
    expect(stored(creem).duration_in_months).toBe(1);
    // Run 2: the monthly price wins the tie (12 cycles) and fails to create.
    failWrites(creem, [ID.priceProMonthly]);
    const { report } = await migrate(creem, repeating(12, [ID.productPro]), true);
    expect(item({ report: report! }, ID.couponProOnly, "discount")).toMatchObject({
      status: "failed",
      error: { code: "dependency_failed", message: expect.stringContaining(ID.priceProMonthly) },
    });
    expect(stored(creem).duration_in_months).toBe(1);
    expect(keysOn(creem)).toEqual(["eng2012_pro_yearly"]);
    // An unrelated discount still writes.
    expect(item({ report: report! }, ID.promoLaunch, "discount").status).toBe("done");
  });

  it("doesn't write the discount when Creem refuses the update that changes its product's billing period", async () => {
    const creem = fakeCreem();
    await migrate(creem, repeating(24, [ID.productPro], withoutMonthly));
    expect(stored(creem).duration_in_months).toBe(2);
    creem.refuse("eng2012_pro_yearly", 409, "billing_period_fixed", "Subscribers exist.");
    const monthlyNow = repeating(24, [ID.productPro], (d) => {
      withoutMonthly(d);
      d.prices.data = d.prices.data.map((p) =>
        p.id === ID.priceProYearly
          ? { ...p, recurring: { ...p.recurring!, interval: "month" } }
          : p,
      );
    });
    const { checked } = await migrate(creem, monthlyNow);
    expect(item(checked, ID.couponProOnly, "discount")).toMatchObject({
      status: "failed",
      error: { code: "dependency_failed", message: expect.stringContaining("eng2012_pro_yearly") },
    });
    const { report } = await migrate(creem, monthlyNow, true);
    expect(item({ report: report! }, ID.couponProOnly, "discount").status).toBe("failed");
    expect(stored(creem).duration_in_months).toBe(2);
  });

  /** A second Stripe product, eng2012-Extra, with one yearly price `price_y2`. */
  const withExtra = (d: Docs) => {
    d.products.data.push({
      ...structuredClone(d.products.data.find((p) => p.id === ID.productPro)!),
      id: "prod_extra",
      name: "eng2012-Extra",
    });
    d.prices.data.push(
      priceLike(d, ID.priceProYearly, { id: "price_y2", product: "prod_extra", lookup_key: null }),
    );
  };

  it.each([
    ["leaves the coupon's applies_to", [ID.productPro], (d: Docs) => withExtra(d)],
    [
      "has its price archived",
      [ID.productPro, "prod_extra"],
      (d: Docs) => {
        withExtra(d);
        d.prices.data = d.prices.data.map((p) =>
          p.id === "price_y2" ? { ...p, active: false } : p,
        );
      },
    ],
  ])(
    "takes a stored yearly product off when it %s and the count changes, and keeps the merchant's",
    async (_, products, change) => {
      const creem = fakeCreem();
      // Run 1: 12 months on A (12 cycles) and Y1, Y2 (1 cycle): the yearly pair wins.
      await migrate(creem, repeating(12, [ID.productPro, "prod_extra"], withExtra));
      expect(stored(creem).duration_in_months).toBe(1);
      expect(keysOn(creem).sort()).toEqual(["eng2012_pro_yearly", "price_y2"]);
      creem.state.products.push(
        productJson("prod_merchant_yearly", {
          billing_type: "recurring",
          billing_period: "every-year",
          currency: "USD",
        }),
      );
      stored(creem).applies_to_products.push("prod_merchant_yearly");
      // Run 2: A and Y1 tie, the monthly A wins (12 cycles).
      const { report } = await migrate(creem, repeating(12, products, change));
      const discount = item({ report: report! }, ID.couponProOnly, "discount");
      expect(discount.status).toBe("done");
      expect(stored(creem).duration_in_months).toBe(12);
      // The stored ones it keeps first, then the one it adds.
      expect(keysOn(creem)).toEqual([null, ID.priceProMonthly]);
      const warning = (code: string) =>
        discount.warnings.filter((w) => w.code === code).map((w) => w.message);
      expect(warning("discount_products_narrowed").join()).toContain("price_y2");
      expect(warning("discount_product_kept").join()).toContain("prod_merchant_yearly");
      expect(warning("discount_product_kept").join()).not.toContain("price_y2");
    },
  );

  it("doesn't write a stored discount's new count when none of the products it names was written", async () => {
    const creem = fakeCreem();
    const failEbook = () =>
      creem.fail(
        (c) =>
          c.path.startsWith("/v1/products") &&
          c.dryRun !== true &&
          c.method !== "GET" &&
          (c.body?.metadata as Record<string, unknown> | undefined)?.stripe_price_id ===
            ID.priceEbook,
        422,
        { code: "invalid_request", message: "Refused." },
      );
    failEbook();
    // Run 1: 12 months on the yearly price only, 1 cycle; the one-time ebook fails.
    await migrate(creem, repeating(12, ["prod_extra"], withExtra), true);
    expect(stored(creem).duration_in_months).toBe(1);
    // Run 2: the coupon applies to the ebook only, which fails again.
    const { report } = await migrate(creem, repeating(12, [ID.productEbook], withExtra), true);
    expect(stored(creem).duration_in_months).toBe(1);
    expect(keysOn(creem)).toEqual(["price_y2"]);
    expect(item({ report: report! }, ID.couponProOnly, "discount")).toMatchObject({
      status: "failed",
      error: { code: "dependency_failed" },
    });
  });

  it("keeps a redeemed discount's count when only a one-time product fits it", async () => {
    const creem = fakeCreem();
    // Run 1: the monthly price wins the tie, 3 cycles.
    await migrate(creem, repeating(3, [ID.productPro]));
    stored(creem).redeem_count = 1;
    // Run 2: a yearly price (1 cycle) and the one-time ebook, which fits any count.
    const { checked, report } = await migrate(
      creem,
      repeating(3, ["prod_extra", ID.productEbook], withExtra),
    );
    expect(item(checked, ID.couponProOnly, "discount").status).toBe("pending");
    expect(item({ report: report! }, ID.couponProOnly, "discount").status).toBe("done");
    expect(stored(creem).duration_in_months).toBe(3);
    const ebook = creem.state.products.find((p) => p.metadata?.stripe_price_id === ID.priceEbook)!;
    expect(keysOn(creem)).toContain(ebook.external_id);
    expect(keysOn(creem)).not.toContain("price_y2");
  });

  it("keeps a redeemed discount's count on the products it fits, and says how to get the new count", async () => {
    const creem = fakeCreem();
    // Run 1: the monthly price wins the tie, 12 cycles.
    await migrate(creem, repeating(12, [ID.productPro]));
    // The yearly price got the stored 12 cycles too, then a buyer redeemed the discount.
    const yearly = creem.state.products.find((p) => p.external_id === "eng2012_pro_yearly")!;
    stored(creem).applies_to_products.push(yearly.id);
    stored(creem).redeem_count = 1;
    // Run 2: the yearly pair wins, 1 cycle, which Creem refuses.
    const { checked, report } = await migrate(
      creem,
      repeating(12, [ID.productPro, "prod_extra"], withExtra),
    );
    expect(item(checked, ID.couponProOnly, "discount").status).toBe("pending");
    const discount = item({ report: report! }, ID.couponProOnly, "discount");
    expect(discount.status).toBe("done");
    expect(stored(creem).duration_in_months).toBe(12);
    expect(keysOn(creem)).toEqual([ID.priceProMonthly]);
    expect(discount.warnings).toContainEqual({
      code: "discount_count_kept",
      message: expect.stringMatching(
        /has been redeemed, so its 12 billing cycles can't change to 1 billing cycle .*create a new discount code/,
      ),
    });
    const narrowed = discount.warnings.find((w) => w.code === "discount_products_narrowed")!;
    expect(narrowed.message).toContain("it lasts 12 billing cycles");
    expect(narrowed.message).toContain("eng2012_pro_yearly");
    expect(narrowed.message).toContain("price_y2");
  });

  it("writes nothing when Creem refuses the update of a redeemed discount no product fits", async () => {
    const creem = fakeCreem();
    // Run 1: the yearly pair wins, 1 cycle; the monthly price joins it in Creem, then it's redeemed.
    await migrate(creem, repeating(12, [ID.productPro, "prod_extra"], withExtra));
    const monthly = creem.state.products.find((p) => p.external_id === ID.priceProMonthly)!;
    stored(creem).applies_to_products.push(monthly.id);
    stored(creem).redeem_count = 1;
    // Run 2: on the monthly price only, 12 cycles: nothing fits the stored 1.
    const docs = repeating(12, [ID.productPro], (d) => {
      withExtra(d);
      d.prices.data = d.prices.data.filter((p) => p.id !== ID.priceProYearly);
    });
    const { checked } = await migrate(creem, docs);
    expect(item(checked, ID.couponProOnly, "discount")).toMatchObject({
      status: "failed",
      error: { code: "discount_redeemed" },
    });
    const before = creem.writes().length;
    const { report } = await migrate(creem, docs, true);
    expect(item({ report: report! }, ID.couponProOnly, "discount").status).toBe("failed");
    expect(
      creem
        .writes()
        .slice(before)
        .filter((c) => c.path.startsWith("/v1/discounts")),
    ).toEqual([]);
    expect(stored(creem).duration_in_months).toBe(1);
    expect(keysOn(creem)).toHaveLength(3);
  });

  it("writes the discount on its other products when a new one-time product failed: its one payment doesn't set the count", async () => {
    const creem = fakeCreem();
    failWrites(creem, [ID.priceDonation]);
    const { report } = await migrate(
      creem,
      repeating(3, [ID.productPro, ID.productDonation]),
      true,
    );
    const discount = item({ report: report! }, ID.couponProOnly, "discount");
    expect(discount.status).toBe("done");
    expect(discount.warnings).toContainEqual({
      code: "product_not_written",
      message: expect.stringContaining(ID.priceDonation),
    });
    expect(keysOn(creem)).toEqual([ID.priceProMonthly]);
  });

  it("keeps a yearly product the merchant keyed themselves, and warns", async () => {
    const creem = fakeCreem();
    await migrate(creem, repeating(12, [ID.productPro]));
    expect(stored(creem).duration_in_months).toBe(12);
    creem.state.products.push(
      productJson("prod_merchant_yearly", {
        billing_type: "recurring",
        billing_period: "every-year",
        currency: "USD",
        external_id: "merchant_yearly",
      }),
    );
    stored(creem).applies_to_products.push("prod_merchant_yearly");
    const { report } = await migrate(creem, repeating(12, [ID.productPro]));
    const discount = item({ report: report! }, ID.couponProOnly, "discount");
    expect(stored(creem).applies_to_products).toContain("prod_merchant_yearly");
    expect(discount.warnings).toContainEqual({
      code: "discount_product_kept",
      message: expect.stringContaining("prod_merchant_yearly"),
    });
  });

  it("removes a former member made from an archived price without --include-archived, by its metadata", async () => {
    const meta = (priceId: string) => ({
      metadata: { stripe_product_id: ID.productPro, stripe_price_id: priceId },
    });
    const catalog = await catalogOf({
      products: [
        productJson("prod_m", { external_id: ID.priceProMonthly, ...meta(ID.priceProMonthly) }),
        productJson("prod_y", { external_id: "eng2012_pro_yearly", ...meta(ID.priceProYearly) }),
        productJson("prod_l", { external_id: ID.priceProLegacy, ...meta(ID.priceProLegacy) }),
        productJson("prod_own", { name: "Own add-on" }),
        productJson("prod_keyed", { name: "Own keyed", external_id: "own_key" }),
      ],
      productGroups: [
        productGroupJson("pgrp_1", {
          name: "eng2012-Pro",
          external_id: ID.productPro,
          products: [
            { id: "prod_m", external_id: ID.priceProMonthly },
            { id: "prod_y", external_id: "eng2012_pro_yearly" },
            { id: "prod_l", external_id: ID.priceProLegacy },
            { id: "prod_own", external_id: null },
            { id: "prod_keyed", external_id: "own_key" },
          ],
        }),
      ],
    });
    const p = await planV2(catalog);
    expect(groupBody(p, ID.productPro)?.products).toEqual([
      { externalId: ID.priceProMonthly },
      { externalId: "eng2012_pro_yearly" },
      { id: "prod_own" },
      { id: "prod_keyed" },
    ]);
    expect(
      item(p, ID.productPro, "product_group").warnings.find(
        (w) => w.code === "group_product_removed",
      )?.message,
    ).toContain(ID.priceProLegacy);
  });
});

describe("creem migrate stripe v2: review round 3, a period change waits for every stored repeating discount", () => {
  const A = ID.priceProMonthly;
  const Y = "eng2012_pro_yearly";
  const D = ID.priceDonation;
  /** The yearly Pro price billed every `count` `interval`s instead (as if its lookup key moved). */
  const billed =
    (interval: string, count = 1) =>
    (d: Docs) => {
      d.prices.data = d.prices.data.map((p) =>
        p.id === ID.priceProYearly
          ? { ...p, recurring: { ...p.recurring!, interval, interval_count: count } }
          : p,
      );
    };
  const both =
    (...changes: ((d: Docs) => void)[]) =>
    (d: Docs) => {
      for (const change of changes) change(d);
    };
  const product = (creem: ReturnType<typeof fakeCreem>, key: string) =>
    creem.state.products.find((p) => p.external_id === key)!;
  const isRemoval =
    (creem: ReturnType<typeof fakeCreem>) =>
    (c: { path: string; method: string; body?: Record<string, unknown> }) =>
      c.path === `/v1/discounts/${stored(creem).id}` &&
      c.method === "PATCH" &&
      Object.keys(c.body ?? {}).join() === "applies_to_products";
  const isProductWrite = (c: { path: string; body?: Record<string, unknown> }, key: string) =>
    c.path.startsWith("/v1/products") && c.body?.external_id === key;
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
  /** Stored: the Pro coupon repeating for 12 cycles on A and Y, both billed monthly. */
  const setUp = async (products = [ID.productPro], change: (d: Docs) => void = billed("month")) => {
    const creem = fakeCreem();
    await migrate(creem, repeating(12, products, change));
    expect(stored(creem)).toMatchObject({ duration: "repeating", duration_in_months: 12 });
    return creem;
  };
  /** Y isn't billed monthly any more, yet the 12-cycle discount still lists it. */
  const loosened = (creem: ReturnType<typeof fakeCreem>, id: string) => {
    const p = creem.state.products.find((x) => x.id === id)!;
    const discount = stored(creem);
    return (
      p.billing_period !== "every-month" &&
      discount.duration === "repeating" &&
      discount.duration_in_months === 12 &&
      discount.applies_to_products.includes(id)
    );
  };

  it("keeps both key_collision items failed when a stored discount under that key loses a product to a period change (--force)", async () => {
    const creem = await setUp();
    const yId = product(creem, Y).id;
    const docs = repeating(12, [ID.productPro], billed("year"));
    // A promotion code whose id is the stored codeless coupon's key.
    docs.promotionCodes.data.push(
      promoLike(docs, ID.promoFriends, { id: ID.couponProOnly, code: "ENG2404CLASH" }),
    );
    const before = creem.writes().length;
    const { report } = await migrate(creem, docs, true);
    const both = report!.items.filter((i) => i.kind === "discount" && i.key === ID.couponProOnly);
    expect(both.map((i) => [i.status, i.error?.code])).toEqual([
      ["failed", "key_collision"],
      ["failed", "key_collision"],
    ]);
    expect(writeAt(creem, isRemoval(creem), before)).toBeLessThan(
      writeAt(creem, (c) => isProductWrite(c, Y), before),
    );
    expect(product(creem, Y).billing_period).toBe("every-year");
    expect(loosened(creem, yId)).toBe(false);
  });

  it("S1: takes the product off a stored discount whose coupon Stripe no longer has before its period changes", async () => {
    const creem = await setUp();
    const yId = product(creem, Y).id;
    const docs = repeating(12, [ID.productPro]);
    docs.coupons.data = docs.coupons.data.filter((c) => c.id !== ID.couponProOnly);
    const before = creem.writes().length;
    const { planned, report } = await migrate(creem, docs);
    expect(request(planned, ID.couponProOnly, "detach_discount_products")).toBeDefined();
    expect(writeAt(creem, isRemoval(creem), before)).toBeLessThan(
      writeAt(creem, (c) => isProductWrite(c, Y), before),
    );
    expect(product(creem, Y).billing_period).toBe("every-year");
    expect(keysOn(creem)).toEqual([A]);
    expect(loosened(creem, yId)).toBe(false);
    expect(item({ report: report! }, ID.couponProOnly, "discount")).toMatchObject({
      action: "update",
      status: "done",
      warnings: expect.arrayContaining([
        expect.objectContaining({ code: "discount_products_removed" }),
      ]),
    });
  });

  it("S1: takes the product off a stored discount the run skips (used up in Stripe)", async () => {
    const creem = await setUp();
    const yId = product(creem, Y).id;
    const docs = repeating(12, [ID.productPro], (d) => {
      d.coupons.data = d.coupons.data.map((c) =>
        c.id === ID.couponProOnly ? { ...c, max_redemptions: 1, times_redeemed: 1 } : c,
      );
    });
    const { checked, report } = await migrate(creem, docs);
    expect(item(checked, ID.couponProOnly, "discount").reason).toBeNull();
    expect(item(checked, ID.couponProOnly, "discount").warnings).toContainEqual(
      expect.objectContaining({ code: "discount_used_up" }),
    );
    expect(item({ report: report! }, Y, "product").status).toBe("done");
    expect(product(creem, Y).billing_period).toBe("every-year");
    expect(keysOn(creem)).toEqual([A]);
    expect(loosened(creem, yId)).toBe(false);
  });

  it("S3: takes the product off before its period changes when the coupon becomes once and its update fails", async () => {
    const creem = await setUp();
    const yId = product(creem, Y).id;
    failRealWrites(creem, (c) => c.path.startsWith("/v1/discounts") && c.body?.duration === "once");
    const docs = repeating(12, [ID.productPro]);
    docs.coupons.data = docs.coupons.data.map((c) =>
      c.id === ID.couponProOnly ? { ...c, duration: "once", duration_in_months: null } : c,
    );
    const { report } = await migrate(creem, docs, true);
    expect(item({ report: report! }, ID.couponProOnly, "discount").status).toBe("failed");
    expect(product(creem, Y).billing_period).toBe("every-year");
    expect(stored(creem).duration_in_months).toBe(12);
    expect(keysOn(creem)).toEqual([A]);
    expect(loosened(creem, yId)).toBe(false);
  });

  it("S4: takes an adopted product off the stored discount before its period changes", async () => {
    const creem = await setUp();
    const y = product(creem, Y);
    const yId = y.id;
    y.external_id = null;
    failRealWrites(creem, (c) => c.path.startsWith("/v1/discounts") && c.method !== "PATCH");
    const { planned, report } = await migrate(creem, repeating(12, [ID.productPro]), true, {
      adoption: { [`adopt:${Y}`]: yId },
    });
    expect(request(planned, ID.couponProOnly, "detach_discount_products")).toMatchObject({
      removed: [Y],
    });
    expect(request(planned, Y, "adopt_product")).toMatchObject({
      dependsOn: expect.arrayContaining([ID.couponProOnly]),
    });
    // The adopted product is the run's Y, not a product the merchant added.
    const discount = item(planned, ID.couponProOnly, "discount");
    expect(discount.warnings.map((w) => w.code)).not.toContain("discount_product_kept");
    expect(
      discount.warnings.find((w) => w.code === "discount_products_narrowed")?.message,
    ).toContain(Y);
    expect(item({ report: report! }, Y, "product").status).toBe("done");
    expect(creem.state.products.find((p) => p.id === yId)!.billing_period).toBe("every-year");
    expect(stored(creem).applies_to_products).not.toContain(yId);
    expect(loosened(creem, yId)).toBe(false);
  });

  it("S5a: holds the period change of the only product when the coupon can't be migrated any more, also with --force", async () => {
    const creem = await setUp([ID.productPro], both(withoutMonthly, billed("month")));
    expect(keysOn(creem)).toEqual([Y]);
    const yId = product(creem, Y).id;
    const docs = repeating(12, [ID.productPro], both(withoutMonthly, billed("week", 8)));
    const { checked } = await migrate(creem, docs);
    expect(item(checked, ID.couponProOnly, "discount").reason?.code).toBe("duration_unsupported");
    expect(item(checked, Y, "product")).toMatchObject({
      status: "failed",
      error: { code: "discount_last_product", hint: expect.stringContaining(stored(creem).id) },
    });
    const forced = await migrate(creem, docs, true);
    expect(item({ report: forced.report! }, Y, "product").status).toBe("failed");
    expect(product(creem, Y).billing_period).toBe("every-month");
    expect(loosened(creem, yId)).toBe(false);
  });

  it("S5b: a period change to weeks waits for the removal, and Creem refusing it holds the change", async () => {
    const creem = await setUp();
    const yId = product(creem, Y).id;
    creem.fail(isRemoval(creem), 409, {
      code: "discount_managed_by_stripe",
      message: "The discount has a Stripe coupon.",
    });
    const docs = repeating(12, [ID.productPro], billed("week", 8));
    const { planned, checked, report } = await migrate(creem, docs, true);
    expect(request(planned, Y, "upsert_product")).toMatchObject({
      dependsOn: expect.arrayContaining([ID.couponProOnly]),
    });
    expect(item(checked, Y, "product").error).toMatchObject({
      code: "dependency_failed",
      message: expect.stringContaining("its billing period changes"),
    });
    expect(item({ report: report! }, Y, "product").status).toBe("failed");
    expect(product(creem, Y).billing_period).toBe("every-month");
    expect(keysOn(creem).sort()).toEqual([Y, A].sort());
    expect(loosened(creem, yId)).toBe(false);
  });

  it("doesn't change the period of the discount's last product, also with --force, and keeps the plan's own removal", async () => {
    // Stored: 12 cycles on A and Y, both monthly. Now A is billed in weeks (no count) and Y yearly.
    const creem = await setUp();
    const yId = product(creem, Y).id;
    const docs = repeating(12, [ID.productPro], (d) => {
      d.prices.data = d.prices.data.map((p) =>
        p.id === ID.priceProMonthly
          ? { ...p, recurring: { ...p.recurring!, interval: "week", interval_count: 2 } }
          : p,
      );
    });
    const before = creem.writes().length;
    const { planned, checked, report } = await migrate(creem, docs, true);
    // The run's own removal of A stays; Y would be the last product, so its change is held.
    expect(request(planned, ID.couponProOnly, "detach_discount_products")).toMatchObject({
      removed: [A],
    });
    expect(item(checked, Y, "product")).toMatchObject({
      status: "failed",
      error: {
        code: "discount_last_product",
        hint: expect.stringContaining(stored(creem).id),
      },
    });
    expect(item({ report: report! }, Y, "product").status).toBe("failed");
    expect(item({ report: report! }, ID.couponProOnly, "discount").status).toBe("failed");
    expect(
      creem
        .writes()
        .slice(before)
        .filter((c) => isProductWrite(c, Y)),
    ).toEqual([]);
    expect(product(creem, Y).billing_period).toBe("every-month");
    expect(keysOn(creem)).toEqual([Y]);
    expect(stored(creem).duration_in_months).toBe(12);
    expect(loosened(creem, yId)).toBe(false);
  });

  it("takes the product off a redeemed discount with --force before its period changes, while the new duration is refused", async () => {
    const creem = await setUp();
    stored(creem).redeem_count = 1;
    const before = creem.writes().length;
    const { checked, report } = await migrate(creem, repeating(6, [ID.productPro]), true);
    expect(item(checked, ID.couponProOnly, "discount")).toMatchObject({
      status: "failed",
      error: { code: "discount_redeemed" },
    });
    expect(item({ report: report! }, ID.couponProOnly, "discount")).toMatchObject({
      status: "failed",
      error: { code: "discount_redeemed" },
    });
    expect(writeAt(creem, isRemoval(creem), before)).toBeLessThan(
      writeAt(creem, (c) => isProductWrite(c, Y), before),
    );
    expect(product(creem, Y).billing_period).toBe("every-year");
    expect(stored(creem).duration_in_months).toBe(12);
    expect(keysOn(creem)).toEqual([A]);
    expect(item({ report: report! }, ID.couponProOnly, "discount").warnings).toContainEqual({
      code: "discount_products_removed",
      message: expect.stringContaining(Y),
    });
  });

  it("leaves the product off when the discount's update fails after its period changed, and the next run puts it back", async () => {
    // Stored: 12 cycles on Y (monthly) and the one-time donation.
    const creem = await setUp(
      [ID.productPro, ID.productDonation],
      both(withoutMonthly, billed("month")),
    );
    expect(keysOn(creem).sort()).toEqual([Y, D].sort());
    let failing = true;
    failRealWrites(
      creem,
      (c) =>
        failing && c.path.startsWith("/v1/discounts") && c.body?.duration_in_months !== undefined,
    );
    // Y is yearly now: 1 cycle on Y and the donation.
    const docs = repeating(12, [ID.productPro, ID.productDonation], withoutMonthly);
    const { report } = await migrate(creem, docs, true);
    expect(item({ report: report! }, Y, "product").status).toBe("done");
    expect(product(creem, Y).billing_period).toBe("every-year");
    expect(item({ report: report! }, ID.couponProOnly, "discount").status).toBe("failed");
    expect(stored(creem).duration_in_months).toBe(12);
    expect(keysOn(creem)).toEqual([D]);
    failing = false;
    await migrate(creem, docs);
    expect(stored(creem).duration_in_months).toBe(1);
    expect(keysOn(creem).sort()).toEqual([Y, D].sort());
  });

  it("puts the product back in the same run when the new count fits its new period", async () => {
    const creem = await setUp(
      [ID.productPro, ID.productDonation],
      both(withoutMonthly, billed("month")),
    );
    const { report } = await migrate(
      creem,
      repeating(12, [ID.productPro, ID.productDonation], withoutMonthly),
    );
    expect(item({ report: report! }, ID.couponProOnly, "discount").status).toBe("done");
    expect(stored(creem).duration_in_months).toBe(1);
    expect(keysOn(creem).sort()).toEqual([Y, D].sort());
  });

  it("takes the product off when its lookup key moves to a yearly price while a stored 12-month discount lists it", async () => {
    const newPrice = (d: Docs, id: string, interval: string, lookup: string | null) =>
      priceLike(d, ID.priceProMonthly, {
        id,
        lookup_key: lookup,
        nickname: `Plan ${interval}`,
        recurring: {
          ...d.prices.data.find((p) => p.id === ID.priceProMonthly)!.recurring!,
          interval,
        },
      });
    const creem = fakeCreem();
    // Run 1: `pro_plan` is a monthly price: 12 cycles on A and pro_plan (Y yearly is left out).
    await migrate(
      creem,
      repeating(12, [ID.productPro], (d) =>
        d.prices.data.push(newPrice(d, "price_m", "month", "pro_plan")),
      ),
    );
    expect(keysOn(creem).sort()).toEqual([A, "pro_plan"].sort());
    const planId = product(creem, "pro_plan").id;
    // Run 2: Stripe moved the lookup key to a new yearly price.
    const before = creem.writes().length;
    const { planned, report } = await migrate(
      creem,
      repeating(12, [ID.productPro], (d) =>
        d.prices.data.push(
          newPrice(d, "price_m", "month", null),
          newPrice(d, "price_y", "year", "pro_plan"),
        ),
      ),
    );
    expect(request(planned, ID.couponProOnly, "detach_discount_products")).toMatchObject({
      removed: ["pro_plan"],
    });
    expect(writeAt(creem, isRemoval(creem), before)).toBeLessThan(
      writeAt(creem, (c) => isProductWrite(c, "pro_plan"), before),
    );
    expect(item({ report: report! }, "pro_plan", "product").status).toBe("done");
    expect(product(creem, "pro_plan").billing_period).toBe("every-year");
    expect(stored(creem).applies_to_products).not.toContain(planId);
    expect(stored(creem).duration_in_months).toBe(12);
    expect(keysOn(creem).sort()).toEqual([A, "price_m"].sort());
  });

  it("finds everything unchanged on a re-run after a period change, and sends no removal", async () => {
    const creem = await setUp();
    const docs = repeating(12, [ID.productPro]);
    await migrate(creem, docs);
    const writes = creem.writes().length;
    const { planned, checked } = await migrate(creem, docs);
    expect(planned.requests.filter((r) => r.type === "detach_discount_products")).toEqual([]);
    expect(checked.report.items.filter((i) => i.status === "failed")).toEqual([]);
    expect(item(checked, ID.couponProOnly, "discount").action).toBe("unchanged");
    expect(creem.writes()).toHaveLength(writes);
  });

  it("waits only for products whose period isn't in Creem yet: an unchanged discount stays unchanged with --force when a stored product's update that keeps its period is refused", async () => {
    const creem = fakeCreem();
    await migrate(creem, repeating(12, [ID.productPro]));
    creem.refuse(A, 422, "invalid_request", "Refused.");
    const renamed = repeating(12, [ID.productPro], (d) => {
      d.products.data = d.products.data.map((p) =>
        p.id === ID.productPro ? { ...p, description: "Renamed" } : p,
      );
    });
    const { planned, checked, report } = await migrate(creem, renamed, true);
    expect(request(planned, ID.couponProOnly)).toMatchObject({ dependsOn: [] });
    expect(item(checked, A, "product").status).toBe("failed");
    expect(item({ report: report! }, ID.couponProOnly, "discount")).toMatchObject({
      action: "unchanged",
      status: null,
    });
  });
});

describe("creem migrate stripe v2: review round 4", () => {
  /** A codeless 10% coupon whose custom id is the id of ENG2012LAUNCH, a 20% promotion code. */
  const colliding = () => {
    const docs = stripeDocs();
    docs.coupons.data.push(
      couponLike(docs, ID.couponProOnly, { id: ID.promoLaunch, name: "eng2404 Ten off" }),
    );
    return docs;
  };
  const discountWrites = (creem: ReturnType<typeof fakeCreem>) =>
    creem
      .writes()
      .filter(
        (c) =>
          c.path.startsWith("/v1/discounts") &&
          (c.body?.external_id === ID.promoLaunch || c.body?.code === "ENG2012LAUNCH"),
      );

  it("fails a codeless coupon and a promotion code with the same key, and writes neither", async () => {
    const p = await planV2(emptyCatalog, {}, colliding());
    const both = p.report.items.filter((i) => i.kind === "discount" && i.key === ID.promoLaunch);
    expect(both.map((i) => i.source).sort((a, b) => a.type.localeCompare(b.type))).toEqual([
      { type: "coupon", id: ID.promoLaunch },
      { type: "promotion_code", id: ID.promoLaunch, coupon_id: ID.couponLaunch },
    ]);
    for (const i of both) {
      expect(i).toMatchObject({ action: "skip", status: "failed" });
      expect(i.error).toMatchObject({ code: "key_collision", status: null });
      expect(i.error?.message).toContain(`coupon ${ID.promoLaunch}`);
      expect(i.error?.message).toContain(`promotion code ${ID.promoLaunch}`);
      expect(i.error?.message).toContain(ID.couponLaunch);
      expect(i.error?.hint).toContain("coupon");
    }
    expect(p.requests.filter((r) => r.key === ID.promoLaunch)).toEqual([]);
    // The launch coupon's other code still writes.
    expect(discountBody(p, ID.promoFriends)).toMatchObject({ code: "ENG2012FRIENDS" });
    expect(migrationExitCode(p.report)).toBe(8);
  });

  it("writes neither discount on a first or a second run, and leaves one an earlier run wrote as it is", async () => {
    const creem = fakeCreem();
    const docs = colliding();
    await migrate(creem, docs, true);
    await migrate(creem, docs, true);
    expect(discountWrites(creem)).toEqual([]);
    expect(creem.state.discounts.filter((d) => d.external_id === ID.promoLaunch)).toEqual([]);
    // A store an earlier run wrote the key to.
    const catalog = await catalogOf({
      discounts: [discountJson("disc_l", { code: "ENG2012LAUNCH", external_id: ID.promoLaunch })],
    });
    const p = await planV2(catalog, {}, docs);
    expect(p.requests.filter((r) => r.key === ID.promoLaunch)).toEqual([]);
    const both = p.report.items.filter((i) => i.kind === "discount" && i.key === ID.promoLaunch);
    expect(both.map((i) => [i.status, i.error?.code, i.creem_id])).toEqual([
      ["failed", "key_collision", "disc_l"],
      ["failed", "key_collision", "disc_l"],
    ]);
  });

  it("orders 12 months and a year as the same period in a group, so the cheaper price comes first", async () => {
    const docs = stripeDocs();
    const yearly = docs.prices.data.find((x) => x.id === ID.priceProYearly)!;
    yearly.unit_amount = 20000;
    docs.prices.data.push(
      priceLike(docs, ID.priceProYearly, {
        id: "price_12m",
        lookup_key: null,
        unit_amount: 30000,
        recurring: { ...yearly.recurring, interval: "month", interval_count: 12 },
      }),
    );
    expect(
      item(await planV2(emptyCatalog, {}, docs), ID.productPro, "product_group").members,
    ).toEqual([ID.priceProMonthly, "eng2012_pro_yearly", "price_12m"]);
  });

  it("names the stored products a repeating discount keeps in one discount_product_kept warning", async () => {
    const catalog = await catalogOf({
      products: [
        productJson("prod_m", { external_id: ID.priceProMonthly }),
        productJson("prod_u", { external_id: ID.priceUsageBase }),
        productJson("prod_merchant_yearly", {
          billing_type: "recurring",
          billing_period: "every-year",
          currency: "USD",
        }),
      ],
      discounts: [
        discountJson("disc_p", {
          external_id: ID.couponProOnly,
          percentage: 10,
          duration: "repeating",
          duration_in_months: 12,
          applies_to_products: ["prod_m", "prod_u", "prod_merchant_yearly"],
        }),
      ],
    });
    const p = await planV2(catalog, {}, repeating(12, [ID.productPro]));
    const kept = item(p, ID.couponProOnly, "discount").warnings.filter(
      (w) => w.code === "discount_product_kept",
    );
    expect(kept).toHaveLength(1);
    expect(kept[0].message).toContain(ID.priceUsageBase);
    expect(kept[0].message).toContain("prod_merchant_yearly");
  });

  it("names only the products a fixed discount leaves out as in another currency, not the stored ones that stay", async () => {
    const catalog = await catalogOf({
      products: [productJson("prod_e", { external_id: ID.priceEbook })],
      discounts: [
        discountJson("disc_f", {
          external_id: ID.couponFiveOff,
          type: "fixed",
          amount: 500,
          currency: "USD",
          percentage: undefined,
          duration: "repeating",
          duration_in_months: 3,
          applies_to_products: ["prod_e"],
        }),
      ],
    });
    const warnings = item(await planV2(catalog), ID.couponFiveOff, "discount").warnings;
    const message = (code: string) => warnings.find((w) => w.code === code)?.message ?? "";
    expect(message("discount_product_kept")).toContain(ID.priceEbook);
    expect(message("discount_currency_mismatch")).toContain(ID.priceWeekly);
    expect(message("discount_currency_mismatch")).not.toContain(ID.priceEbook);
  });
});
