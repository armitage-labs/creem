import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { harness } from "./helpers";
import { fakeCreem, productJson } from "./migrate-fixtures";
import {
  FILE_BYTES,
  GUMROAD_TOKEN,
  GUMROAD_USER,
  ID,
  gumroadDocs,
  gumroadFetch,
} from "./migrate-gumroad-fixtures";
import { readCreemCatalog } from "../src/lib/migration/catalog";
import { checkMigration, executeMigration } from "../src/lib/migration/writer";
import { GumroadClient, fetchGumroadCatalog } from "../src/lib/migration/gumroad/source";
import {
  encodeGumroadId,
  fileKey,
  fromGumroad,
  offerKey,
  productKey,
} from "../src/lib/migration/gumroad/map";
import type { MigrationPlan, MigrationRequest } from "../src/lib/migration/plan";

const NOW = new Date("2026-12-16T12:00:00.000Z");
const GOLDEN = join(__dirname, "fixtures", "gumroad", "golden");
const emptyCatalog = { products: [], productGroups: [], discounts: [], meters: [] };
afterEach(() => vi.unstubAllGlobals());

async function gumroadObjects(
  docs = gumroadDocs(),
  options: { pageSize?: number; codePageSize?: number; includeArchived?: boolean } = {},
) {
  const gumroad = gumroadFetch(docs, options);
  const client = new GumroadClient(GUMROAD_TOKEN, { fetch: gumroad.fetcher, delayMs: 0 });
  const read = await fetchGumroadCatalog(client, {
    user: GUMROAD_USER,
    downloadDir: mkdtempSync(join(tmpdir(), "creem-gumroad-test-")),
    includeArchived: options.includeArchived,
  });
  return { ...read, gumroad };
}
async function plan(catalog = emptyCatalog, options: { includeArchived?: boolean } = {}) {
  const { objects } = await gumroadObjects(gumroadDocs(), options);
  return fromGumroad(objects, catalog, { now: NOW, ...options });
}
const item = (p: Pick<MigrationPlan, "report">, key: string) =>
  p.report.items.find((i) => i.key === key)!;
const request = (p: MigrationPlan, key: string, type?: MigrationRequest["type"]) =>
  p.requests.find((r) => r.key === key && (!type || r.type === type))!;
const body = (p: MigrationPlan, id: string) => {
  const r = request(p, productKey(id), "upsert_product");
  return r?.type === "upsert_product" ? r.request.createProductRequestEntity : undefined;
};
const discount = (p: MigrationPlan, id: string) => {
  const r = request(p, offerKey(id), "upsert_discount");
  return r?.type === "upsert_discount" ? r.request.createDiscountRequestEntity : undefined;
};
const codes = (p: Pick<MigrationPlan, "report">, key: string) =>
  item(p, key).warnings.map((w) => w.code);

async function migrate(
  creem: ReturnType<typeof fakeCreem>,
  options: { adoption?: Record<string, string>; includeArchived?: boolean } = {},
) {
  const { objects, gumroad } = await gumroadObjects(gumroadDocs(), options);
  const catalog = await readCreemCatalog(creem.client);
  const planned = fromGumroad(objects, catalog, { now: NOW, ...options });
  const checked = await checkMigration(creem.client, planned);
  const report = await executeMigration(creem.client, checked, {
    files: objects.fileDigests,
    fetch: gumroad.fetcher,
    delayMs: 0,
  });
  return { plan: planned, checked, report, slotPosts: gumroad.slotPosts };
}

describe("Gumroad source", () => {
  it("reads with GETs only, the token in the Authorization header, and every page", async () => {
    const { objects, failures, gumroad } = await gumroadObjects(gumroadDocs(), {
      pageSize: 5,
      codePageSize: 1,
    });
    expect(failures).toEqual([]);
    expect(objects.products).toHaveLength(17);
    const products = gumroad.requests.filter((r) => new URL(r.url).pathname === "/v2/products");
    expect(products.map((r) => new URL(r.url).searchParams.get("page_key"))).toEqual([
      null,
      "5",
      "10",
      "15",
    ]);
    for (const r of gumroad.requests) {
      expect(r.authorization).toBe(`Bearer ${GUMROAD_TOKEN}`);
      expect(r.url).not.toContain(GUMROAD_TOKEN);
    }
    // One code per page: SAVE20, SPRING and the universal FIVEOFF take three pages.
    const oneTimeCodes = gumroad.requests.filter((r) =>
      r.url.includes(`/products/${encodeURIComponent(ID.oneTime)}/offer_codes`),
    );
    expect(oneTimeCodes).toHaveLength(3);
  });

  it("reads files only for products the plan writes, downloads them without the token, and keeps no URL", async () => {
    const { objects, gumroad } = await gumroadObjects();
    const detailed = gumroad.requests
      .map((r) => decodeURIComponent(new URL(r.url).pathname))
      .filter((path) => /^\/v2\/products\/[^]+$/.test(path) && !path.endsWith("/offer_codes"));
    expect(detailed).not.toContain(`/v2/products/${ID.bundle}`);
    expect(detailed).not.toContain(`/v2/products/${ID.unpublished}`);
    expect(detailed).toContain(`/v2/products/${ID.oneTime}`);
    expect(gumroad.downloads).toEqual([
      { url: expect.stringContaining("files.gumroad.test"), authorization: null },
    ]);
    expect(objects.fileDigests[ID.fileZip]).toMatchObject({ size: FILE_BYTES.length });
    expect(JSON.stringify(objects)).not.toContain("X-Amz-Signature");
    expect(JSON.stringify(objects)).not.toContain("figma.example");
  });

  it("dedupes an offer code listed under several products", async () => {
    const { objects } = await gumroadObjects();
    const percent = objects.offerCodes.filter((c) => c.code.id === ID.codePercent);
    expect(percent).toEqual([expect.objectContaining({ productIds: [ID.oneTime, ID.membership] })]);
    const universal = objects.offerCodes.find((c) => c.code.id === ID.codeFixed)!;
    expect(universal.productIds.length).toBeGreaterThan(10);
  });

  it("retries a 429 after Retry-After, and reports a failed read without the token", async () => {
    const gumroad = gumroadFetch();
    gumroad.rateLimit("/products");
    gumroad.fail(`/products/${ID.membership}`, 500);
    const client = new GumroadClient(GUMROAD_TOKEN, { fetch: gumroad.fetcher, delayMs: 0 });
    const started = Date.now();
    const { objects, failures } = await fetchGumroadCatalog(client, {
      user: GUMROAD_USER,
      downloadDir: mkdtempSync(join(tmpdir(), "creem-gumroad-test-")),
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(objects.products).toHaveLength(17);
    expect(failures).toEqual([
      { kind: `product ${ID.membership}`, message: expect.stringContaining("(500)") },
    ]);
    expect(JSON.stringify(failures)).not.toContain(GUMROAD_TOKEN);
  });
});

describe("fromGumroad against an empty Creem store", () => {
  it("matches the golden plan", async () => {
    const p = await plan();
    await expect(JSON.stringify(p.requests, null, 2) + "\n").toMatchFileSnapshot(
      join(GOLDEN, "empty-store.requests.json"),
    );
    const lines = p.report.items.map((i) =>
      [i.kind, i.key, i.action, i.reason?.code ?? "-", ...i.warnings.map((w) => `!${w.code}`)].join(
        " ",
      ),
    );
    await expect(lines.join("\n") + "\n").toMatchFileSnapshot(
      join(GOLDEN, "empty-store.items.txt"),
    );
  });

  it("keys every object by its Gumroad id, reversibly and within Creem's key pattern", async () => {
    expect(encodeGumroadId("A-m3CDDC5dlrSdKZp0RFhA==")).toBe("A-m3CDDC5dlrSdKZp0RFhA.3D.3D");
    expect(encodeGumroadId("a+b/c_d.e")).toBe("a.2Bb.2Fc_d.2Ee");
    // `.` is escaped too, so an id that looks like an escape can't collide.
    expect(encodeGumroadId("x.3D")).not.toBe(encodeGumroadId("x="));
    const p = await plan();
    const keys = new Set([
      ...Object.values(ID).flatMap((id) => [productKey(id), offerKey(id), fileKey(id)]),
    ]);
    for (const i of p.report.items) {
      expect(keys.has(i.key), i.key).toBe(true);
      expect(i.key).toMatch(/^[A-Za-z0-9_.:-]{1,255}$/);
    }
  });

  it("maps a one-time product, with its warnings", async () => {
    const p = await plan();
    expect(body(p, ID.oneTime)).toMatchObject({
      externalId: productKey(ID.oneTime),
      name: "Icon pack",
      description: "200 icons for your app.",
      price: 1500,
      currency: "USD",
      billingType: "onetime",
    });
    expect(codes(p, productKey(ID.oneTime))).toEqual([
      "ppp_prices_not_migrated",
      "custom_fields_not_migrated",
      "purchase_limit_not_migrated",
      "image_not_migrated",
      "rich_content_not_migrated",
    ]);
  });

  it("skips variant products and tiered memberships: Gumroad answers their options without an id", async () => {
    const p = await plan();
    expect(item(p, productKey(ID.variant)).reason?.code).toBe("variant_ids_unavailable");
    expect(item(p, productKey(ID.tiered)).reason?.code).toBe("variant_ids_unavailable");
    expect(item(p, productKey(ID.twoCategories)).reason?.code).toBe("multiple_variant_categories");
    expect(p.report.items.some((i) => i.kind === "product_group")).toBe(false);
  });

  it("maps memberships to recurring products, every two years as a custom 24 months", async () => {
    const p = await plan();
    expect(body(p, ID.membership)).toMatchObject({
      price: 900,
      billingType: "recurring",
      billingPeriod: "every-month",
    });
    expect(body(p, ID.twoYears)).toMatchObject({
      price: 9900,
      billingType: "recurring",
      billingPeriod: "custom",
      recurringInterval: "month",
      recurringIntervalCount: 24,
    });
  });

  it("maps pay what you want and free products", async () => {
    const p = await plan();
    expect(body(p, ID.pwyw)).toMatchObject({ price: 500, payWhatYouWant: true });
    expect(body(p, ID.pwywRecurring)).toMatchObject({ price: 300, billingType: "recurring" });
    expect(body(p, ID.pwywRecurring)?.payWhatYouWant).toBeUndefined();
    expect(codes(p, productKey(ID.pwywRecurring))).toEqual(["pwyw_recurring_unsupported"]);
    expect(body(p, ID.free)).toMatchObject({ price: 0, billingType: "onetime" });
    expect(codes(p, productKey(ID.free))).toEqual(["pwyw_free"]);
    expect(item(p, productKey(ID.freeRecurring)).reason?.code).toBe("free_recurring_unsupported");
  });

  it("skips bundles, physical, deleted, preorder, unpublished and unsupported-currency products", async () => {
    const p = await plan();
    const reason = (id: string) => item(p, productKey(id)).reason?.code;
    expect(reason(ID.bundle)).toBe("bundle_unsupported");
    expect(reason(ID.physical)).toBe("physical_unsupported");
    expect(reason(ID.deleted)).toBe("deleted");
    expect(reason(ID.preorder)).toBe("preorder_unsupported");
    expect(reason(ID.unpublished)).toBe("unpublished");
    expect(reason(ID.gbp)).toBe("currency_unsupported");
  });

  it("writes an unpublished product archived with --include-archived, never a deleted one", async () => {
    const p = await plan(emptyCatalog, { includeArchived: true });
    expect(body(p, ID.unpublished)).toMatchObject({ status: "archived", price: 3000 });
    expect(item(p, productKey(ID.deleted)).reason?.code).toBe("deleted");
  });

  it("maps uploaded files to file features and reports a link file", async () => {
    const p = await plan();
    expect(request(p, fileKey(ID.fileZip))).toMatchObject({
      type: "upload_file",
      lsFileId: ID.fileZip,
      request: { filename: "icons.zip", contentType: "application/zip", size: FILE_BYTES.length },
    });
    expect(body(p, ID.oneTime)?.features).toEqual([
      {
        type: "file",
        externalId: fileKey(ID.fileZip),
        description: "icons.zip",
        file: { files: [{ id: `upload:${fileKey(ID.fileZip)}` }] },
      },
    ]);
    expect(item(p, fileKey(ID.fileLink))).toMatchObject({
      action: "skip",
      reason: { code: "file_link_unsupported" },
    });
    expect(JSON.stringify(p)).not.toContain("figma.example");
  });

  it("maps percentage and fixed codes, scoped to the products they appeared under", async () => {
    const p = await plan();
    expect(discount(p, ID.codePercent)).toEqual({
      externalId: offerKey(ID.codePercent),
      name: "SAVE20",
      code: "SAVE20",
      type: "percentage",
      percentage: 20,
      duration: "forever",
      maxRedemptions: 60,
      expiryDate: new Date("2027-06-30T23:59:59Z"),
      appliesToProductExternalIds: [productKey(ID.oneTime), productKey(ID.membership)],
    });
    expect(codes(p, offerKey(ID.codePercent))).toEqual(["discount_duration_assumed"]);
    const fixed = discount(p, ID.codeFixed)!;
    expect(fixed).toMatchObject({ type: "fixed", amount: 500, currency: "USD" });
    expect(fixed.appliesToProductExternalIds).not.toContain(productKey(ID.eur));
    expect(fixed.appliesToProductExternalIds).toContain(productKey(ID.pwyw));
    expect(codes(p, offerKey(ID.codeFixed))).toEqual([
      "applies_to_migrated_products",
      "discount_currency_products_excluded",
      "discount_duration_assumed",
      "auto_apply_not_migrated",
    ]);
  });

  it("makes a 100% code repeating, and skips scheduled, minimum-amount and unmigrated-product codes", async () => {
    const p = await plan();
    expect(discount(p, ID.codeFull)).toMatchObject({
      duration: "repeating",
      durationInMonths: 1200,
      appliesToProductExternalIds: [productKey(ID.membership)],
    });
    expect(item(p, offerKey(ID.codeScheduled)).reason?.code).toBe("start_date_unsupported");
    expect(item(p, offerKey(ID.codeMinimum)).reason?.code).toBe("minimum_amount_unsupported");
    expect(item(p, offerKey(ID.codeBundle)).reason?.code).toBe("discount_products_not_migrated");
  });

  it("lists what isn't migrated once", async () => {
    const p = await plan();
    expect(p.report.not_migrated.map((n) => n.kind)).toEqual([
      "customers",
      "subscriptions",
      "sales",
      "license_keys",
      "workflows",
      "webhooks",
    ]);
    expect(p.report.source).toEqual({
      provider: "gumroad",
      store_id: GUMROAD_USER.id,
      store_name: GUMROAD_USER.name,
      currency: "USD",
    });
  });
});

describe("fromGumroad against a Creem store", () => {
  it("writes everything, uploads the file once, and finds everything unchanged on a second run", async () => {
    const creem = fakeCreem();
    const first = await migrate(creem);
    expect(first.report.summary.failed).toBe(0);
    expect(item({ report: first.report }, fileKey(ID.fileZip)).status).toBe("done");
    expect(first.slotPosts.map((s) => s.file.toString())).toEqual([FILE_BYTES.toString()]);
    const writes = creem.writes().length;
    const second = await migrate(creem);
    const planned = second.checked.report.items.filter((i) => i.action !== "skip");
    expect(planned.length).toBeGreaterThan(0);
    expect(planned.filter((i) => i.action !== "unchanged")).toEqual([]);
    expect(second.slotPosts).toEqual([]);
    expect(creem.writes()).toHaveLength(writes);
  });
});

describe("fromGumroad adoption", () => {
  it("proposes adopting an unkeyed Creem product with the same name, and PATCHes its key when accepted", async () => {
    const creem = fakeCreem({
      products: [productJson("prod_1", { name: "Icon pack", price: 1500, currency: "USD" })],
    });
    const key = productKey(ID.oneTime);
    const pending = await migrate(creem);
    expect(pending.plan.report.proposals).toMatchObject([
      { id: `adopt:${key}`, decision: "pending", candidates: [{ creem_id: "prod_1" }] },
    ]);
    expect(item(pending.plan, key).reason?.code).toBe("adoption_unconfirmed");
    const accepted = await migrate(creem, { adoption: { [`adopt:${key}`]: "prod_1" } });
    expect(item({ report: accepted.report }, key)).toMatchObject({
      adopted_from: "prod_1",
      status: "done",
    });
    expect(creem.writes()).toContainEqual(
      expect.objectContaining({
        method: "PATCH",
        path: "/v1/products/prod_1",
        body: expect.objectContaining({ external_id: key }),
      }),
    );
  });
});

describe("creem migrate gumroad", () => {
  const base = ["migrate", "gumroad", "--gumroad-token", GUMROAD_TOKEN];
  function setup() {
    const gumroad = gumroadFetch();
    vi.stubGlobal("fetch", gumroad.fetcher);
    const creem = fakeCreem();
    const h = harness(creem.client);
    return { gumroad, creem, h };
  }

  it("fails before any fetch without a token", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    vi.stubEnv("GUMROAD_ACCESS_TOKEN", "");
    const r = await harness().run(["migrate", "gumroad", "--json"]);
    vi.unstubAllEnvs();
    expect(r.code).toBe(2);
    expect(JSON.parse(r.stderr).error.message).toContain("--gumroad-token");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("reads the token from GUMROAD_ACCESS_TOKEN, and never prints it or sends it to Creem", async () => {
    const { creem, h, gumroad } = setup();
    vi.stubEnv("GUMROAD_ACCESS_TOKEN", GUMROAD_TOKEN);
    const r = await h.run(["--json", "migrate", "gumroad", "--yes"]);
    vi.unstubAllEnvs();
    expect(r.code, r.stderr).toBe(0);
    expect(gumroad.requests.length).toBeGreaterThan(0);
    expect(JSON.stringify(creem.calls)).not.toContain(GUMROAD_TOKEN);
    expect(r.stdout + r.stderr).not.toContain(GUMROAD_TOKEN);
    expect(r.stdout).not.toContain("X-Amz-Signature");
  });

  it("--json prints the plan and writes nothing; --yes runs it, and a second run writes nothing", async () => {
    const { creem, h } = setup();
    const planned = await h.run(["--json", ...base]);
    expect(planned.code, planned.stderr).toBe(0);
    expect(JSON.parse(planned.stdout)).toMatchObject({
      schema: "creem.migration_report",
      mode: "plan",
      source: { provider: "gumroad", store_id: GUMROAD_USER.id },
    });
    expect(creem.writes()).toEqual([]);
    const first = await h.run(["--json", ...base, "--yes"]);
    expect(first.code, first.stderr).toBe(0);
    expect(JSON.parse(first.stdout)).toMatchObject({ mode: "run", summary: { failed: 0 } });
    const writes = creem.writes().length;
    const second = await h.run(["--json", ...base, "--yes"]);
    expect(JSON.parse(second.stdout).summary).toMatchObject({ create: 0, update: 0 });
    expect(creem.writes()).toHaveLength(writes);
  });

  it("prints the plan and says what isn't migrated", async () => {
    const { h } = setup();
    const r = await h.run([...base, "--dry-run"]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain("Gumroad → Creem");
    expect(r.stdout).toContain(productKey(ID.oneTime));
    expect(r.stdout).toContain(
      "Not migrated: customers, subscriptions, sales, issued license keys, workflows and emails, webhooks.",
    );
  });
});
