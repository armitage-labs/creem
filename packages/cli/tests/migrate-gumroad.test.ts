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
  variantKey,
} from "../src/lib/migration/gumroad/map";
import type { MigrationPlan, MigrationRequest } from "../src/lib/migration/plan";

const NOW = new Date("2026-12-16T12:00:00.000Z");
const GOLDEN = join(__dirname, "fixtures", "gumroad", "golden");
const emptyCatalog = { products: [], productGroups: [], discounts: [], meters: [] };
afterEach(() => vi.unstubAllGlobals());

async function gumroadObjects(
  docs = gumroadDocs(),
  options: {
    pageSize?: number;
    codePageSize?: number;
    variantPageSize?: number;
    includeArchived?: boolean;
  } = {},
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
async function plan(
  catalog = emptyCatalog,
  options: { includeArchived?: boolean; includeMembershipCodes?: boolean } = {},
) {
  const { objects } = await gumroadObjects(gumroadDocs(), options);
  return fromGumroad(objects, catalog, { now: NOW, ...options });
}
const item = (p: Pick<MigrationPlan, "report">, key: string) =>
  p.report.items.find((i) => i.key === key)!;
const request = (p: MigrationPlan, key: string, type?: MigrationRequest["type"]) =>
  p.requests.find((r) => r.key === key && (!type || r.type === type))!;
const body = (p: MigrationPlan, id: string) => bodyOf(p, productKey(id));
const bodyOf = (p: MigrationPlan, key: string) => {
  const r = request(p, key, "upsert_product");
  return r?.type === "upsert_product" ? r.request.createProductRequestEntity : undefined;
};
/** The keys of the Creem products a tiered membership tier makes, monthly then yearly. */
const tierKeys = (id: string) => [variantKey(id, "monthly"), variantKey(id, "yearly")];
const discount = (p: MigrationPlan, id: string) => {
  const r = request(p, offerKey(id), "upsert_discount");
  return r?.type === "upsert_discount" ? r.request.createDiscountRequestEntity : undefined;
};
const codes = (p: Pick<MigrationPlan, "report">, key: string) =>
  item(p, key).warnings.map((w) => w.code);

async function migrate(
  creem: ReturnType<typeof fakeCreem>,
  options: {
    adoption?: Record<string, string>;
    includeArchived?: boolean;
    includeMembershipCodes?: boolean;
    docs?: ReturnType<typeof gumroadDocs>;
  } = {},
) {
  const { docs, ...rest } = options;
  const { objects, gumroad } = await gumroadObjects(docs ?? gumroadDocs(), rest);
  const catalog = await readCreemCatalog(creem.client);
  const planned = fromGumroad(objects, catalog, { now: NOW, ...rest });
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
    expect(objects.products).toHaveLength(19);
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

  it("makes GET requests only, to Gumroad and its file downloads", async () => {
    const { gumroad } = await gumroadObjects();
    expect(gumroad.fetcher).toHaveBeenCalled();
    for (const [input, init] of gumroad.fetcher.mock.calls) {
      const method = input instanceof Request ? input.method : (init?.method ?? "GET");
      expect(method).toBe("GET");
    }
  });

  it("reads the variant ids page by page, only for products with variants the plan may write", async () => {
    const { objects, failures, gumroad } = await gumroadObjects(gumroadDocs(), {
      variantPageSize: 1,
    });
    expect(failures).toEqual([]);
    const paths = gumroad.requests.map((r) => {
      const url = new URL(r.url);
      return `${decodeURIComponent(url.pathname)}${url.search}`;
    });
    const tiered = `/v2/products/${ID.tiered}/variant_categories`;
    expect(paths.filter((p) => p.startsWith(tiered))).toEqual([
      tiered,
      `${tiered}/${ID.categoryTier}/variants`,
      `${tiered}/${ID.categoryTier}/variants?page_key=1`,
    ]);
    const read = objects.products.find((p) => p.id === ID.tiered)!.variant_categories;
    expect(read).toEqual([
      {
        id: ID.categoryTier,
        title: "Tier",
        variants: [
          { id: ID.tierBasic, name: "Basic", price_difference_cents: 0, max_purchase_count: null },
          { id: ID.tierPro, name: "Pro", price_difference_cents: 0, max_purchase_count: null },
        ],
      },
    ]);
    // Products skipped as a whole cost no variant read.
    const variantReads = paths.filter((p) => p.includes("/variant_categories"));
    for (const id of [ID.twoCategories, ID.oneTime, ID.bundle, ID.deleted])
      expect(variantReads.some((p) => p.includes(`/products/${id}/`))).toBe(false);
  });

  it("reports a failed variant read and skips that product", async () => {
    const gumroad = gumroadFetch();
    gumroad.fail(`/products/${ID.tiered}/variant_categories`, 500);
    const client = new GumroadClient(GUMROAD_TOKEN, { fetch: gumroad.fetcher, delayMs: 0 });
    const { objects, failures } = await fetchGumroadCatalog(client, {
      user: GUMROAD_USER,
      downloadDir: mkdtempSync(join(tmpdir(), "creem-gumroad-test-")),
    });
    expect(failures).toEqual([
      { kind: `variants of product ${ID.tiered}`, message: expect.stringContaining("(500)") },
    ]);
    const p = fromGumroad(objects, emptyCatalog, { now: NOW });
    expect(item(p, productKey(ID.tiered)).reason?.code).toBe("variants_not_read");
    // Its files aren't read either.
    expect(objects.details[ID.tiered]).toBeUndefined();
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
      { url: expect.stringContaining(encodeURIComponent(ID.fileZip)), authorization: null },
      { url: expect.stringContaining(encodeURIComponent(ID.fileGuide)), authorization: null },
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
    expect(objects.products).toHaveLength(19);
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
      ...Object.values(ID).flatMap((id) => [
        productKey(id),
        offerKey(id),
        fileKey(id),
        variantKey(id),
        ...tierKeys(id),
      ]),
    ]);
    expect(variantKey("Tv-pro/x==", "every_two_years")).toBe(
      "gumroad_variant_Tv-pro.2Fx.3D.3D.every_two_years",
    );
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

  it("maps a product with one variant category to one product per option, keyed by its variant id", async () => {
    const p = await plan();
    expect(item(p, productKey(ID.variant))).toBeUndefined();
    expect(bodyOf(p, variantKey(ID.optionPersonal))).toMatchObject({
      externalId: variantKey(ID.optionPersonal),
      name: "Font - Personal",
      description: "Font",
      price: 2000,
      billingType: "onetime",
    });
    expect(bodyOf(p, variantKey(ID.optionCommercial))).toMatchObject({
      name: "Font - Commercial",
      price: 5000,
      billingType: "onetime",
    });
    expect(item(p, variantKey(ID.optionCommercial)).source).toEqual({
      type: "variant",
      id: ID.optionCommercial,
      product_id: ID.variant,
    });
    // The option's purchasing power parity prices are reported, not migrated.
    expect(codes(p, variantKey(ID.optionCommercial))).toEqual(["ppp_prices_not_migrated"]);
    expect(codes(p, variantKey(ID.optionPersonal))).toEqual([]);
    // One-time products make no product group.
    expect(item(p, productKey(ID.variant))).toBeUndefined();
    expect(p.requests.some((r) => r.key === productKey(ID.variant))).toBe(false);
  });

  it("maps a tiered membership to one recurring product per tier and recurrence, in one product group", async () => {
    const p = await plan();
    const [basicMonthly, basicYearly] = tierKeys(ID.tierBasic);
    const [proMonthly, proYearly] = tierKeys(ID.tierPro);
    expect(bodyOf(p, basicMonthly)).toMatchObject({
      name: "Studio membership - Basic - Monthly",
      price: 500,
      billingType: "recurring",
      billingPeriod: "every-month",
    });
    expect(bodyOf(p, basicYearly)).toMatchObject({
      name: "Studio membership - Basic - Yearly",
      price: 5000,
      billingPeriod: "every-year",
    });
    expect(bodyOf(p, proMonthly)).toMatchObject({ price: 1500, billingPeriod: "every-month" });
    expect(bodyOf(p, proYearly)).toMatchObject({ price: 15000, billingPeriod: "every-year" });
    expect(request(p, productKey(ID.tiered), "upsert_product_group")).toEqual({
      type: "upsert_product_group",
      key: productKey(ID.tiered),
      request: {
        createProductGroupRequestEntity: {
          externalId: productKey(ID.tiered),
          name: "Studio membership",
          products: [basicMonthly, proMonthly, basicYearly, proYearly].map((externalId) => ({
            externalId,
          })),
        },
      },
    });
    const group = p.report.items.find((i) => i.kind === "product_group")!;
    expect(group).toMatchObject({
      key: productKey(ID.tiered),
      action: "create",
      members: [basicMonthly, proMonthly, basicYearly, proYearly],
    });
    expect(p.report.items.filter((i) => i.kind === "product_group")).toHaveLength(1);
    // The group is written after its products and before the discounts.
    const types = p.requests.map((r) => r.type);
    expect(types.lastIndexOf("upsert_product")).toBeLessThan(types.indexOf("upsert_product_group"));
    expect(types.indexOf("upsert_product_group")).toBeLessThan(types.indexOf("upsert_discount"));
  });

  it("applies the pay-what-you-want rules to each option and tier", async () => {
    const docs = gumroadDocs();
    const [font, tiered] = [ID.variant, ID.tiered].map(
      (id) => docs.products.find((p) => p.id === id)!,
    );
    // Outside tiered memberships the product's setting decides, for every
    // option; Gumroad answers the option's own flag false.
    font.customizable_price = true;
    tiered.variants[0].options[1].is_pay_what_you_want = true;
    tiered.variants[0].options[1].recurrence_prices.monthly.suggested_price_cents = 2000;
    const { objects } = await gumroadObjects(docs);
    const p = fromGumroad(objects, emptyCatalog, { now: NOW });
    expect(bodyOf(p, variantKey(ID.optionPersonal))).toMatchObject({
      price: 2000,
      payWhatYouWant: true,
    });
    expect(bodyOf(p, variantKey(ID.optionCommercial))).toMatchObject({
      price: 5000,
      payWhatYouWant: true,
    });
    // An option's flag alone doesn't make a product with options pay what you want.
    const plain = gumroadDocs();
    plain.products.find((p) => p.id === ID.variant)!.variants[0].options[0].is_pay_what_you_want =
      true;
    const fixed = fromGumroad((await gumroadObjects(plain)).objects, emptyCatalog, { now: NOW });
    expect(bodyOf(fixed, variantKey(ID.optionPersonal))?.payWhatYouWant).toBeUndefined();
    const [proMonthly] = tierKeys(ID.tierPro);
    expect(bodyOf(p, proMonthly)).toMatchObject({ price: 1500, billingType: "recurring" });
    expect(bodyOf(p, proMonthly)?.payWhatYouWant).toBeUndefined();
    expect(codes(p, proMonthly)).toEqual(["pwyw_recurring_unsupported"]);
    expect(codes(p, tierKeys(ID.tierBasic)[0])).toEqual([]);
  });

  it("skips a product whose options can't be joined to their variant ids, and never guesses", async () => {
    const p = await plan();
    expect(item(p, productKey(ID.variantAmbiguous)).reason).toMatchObject({
      code: "variant_join_ambiguous",
      message: expect.stringContaining('"Small"'),
    });
    expect(item(p, productKey(ID.variantNoCategory)).reason).toMatchObject({
      code: "variant_join_missing",
      message: expect.stringContaining('no variant category titled "Edition"'),
    });
    for (const id of [ID.optionSmall, ID.optionSmallAgain])
      expect(p.report.items.some((i) => i.key === variantKey(id))).toBe(false);
    expect(item(p, productKey(ID.twoCategories)).reason?.code).toBe("multiple_variant_categories");
  });

  it("skips an option whose name the Variants API answers differently", async () => {
    const docs = gumroadDocs();
    docs.variantCategories[ID.variant][0].variants[1].name = "Commercial license";
    const { objects } = await gumroadObjects(docs);
    const p = fromGumroad(objects, emptyCatalog, { now: NOW });
    expect(item(p, productKey(ID.variant)).reason).toMatchObject({
      code: "variant_join_missing",
      message: expect.stringMatching(
        /no variant named "Commercial".*no option named "Commercial license"/,
      ),
    });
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
      sourceFileId: ID.fileZip,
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
    // The membership it also applies to is left out: Gumroad doesn't answer the duration.
    expect(discount(p, ID.codePercent)).toEqual({
      externalId: offerKey(ID.codePercent),
      name: "SAVE20",
      code: "SAVE20",
      type: "percentage",
      percentage: 20,
      duration: "forever",
      maxRedemptions: 60,
      expiryDate: new Date("2027-06-30T23:59:59Z"),
      appliesToProductExternalIds: [productKey(ID.oneTime)],
    });
    expect(item(p, offerKey(ID.codePercent)).warnings).toEqual([
      expect.objectContaining({
        code: "discount_memberships_excluded",
        message: expect.stringContaining("--include-membership-codes"),
      }),
      expect.objectContaining({
        code: "discount_limits_unknown",
        message: expect.stringMatching(
          /certain options.*new or existing customers.*minimum quantity/,
        ),
      }),
    ]);
    const fixed = discount(p, ID.codeFixed)!;
    expect(fixed).toMatchObject({ type: "fixed", amount: 500, currency: "USD" });
    expect(fixed.appliesToProductExternalIds).toContain(productKey(ID.oneTime));
    expect(fixed.appliesToProductExternalIds).not.toContain(productKey(ID.eur));
    expect(codes(p, offerKey(ID.codeFixed))).toEqual([
      "applies_to_migrated_products",
      "discount_memberships_excluded",
      "discount_limits_unknown",
      "auto_apply_not_migrated",
    ]);
  });

  it("applies a universal code only to the products Gumroad lists it under", async () => {
    const p = await plan();
    const applies = discount(p, ID.codeFixed)!.appliesToProductExternalIds;
    // The seller excluded the brush set from it.
    expect(applies).not.toContain(productKey(ID.pwyw));
    expect(applies).toEqual(expect.arrayContaining([productKey(ID.oneTime), productKey(ID.free)]));
    expect(item(p, offerKey(ID.codeFixed)).warnings[0].message).toContain(
      "every product the seller didn't exclude",
    );
  });

  it("applies a code of a product with variants to every product made from it", async () => {
    const p = await plan();
    expect(discount(p, ID.codeVariant)?.appliesToProductExternalIds).toEqual([
      variantKey(ID.optionPersonal),
      variantKey(ID.optionCommercial),
    ]);
    // A universal code covers them too.
    expect(discount(p, ID.codeFixed)?.appliesToProductExternalIds).toEqual(
      expect.arrayContaining([variantKey(ID.optionPersonal), variantKey(ID.optionCommercial)]),
    );
    const members = await plan(emptyCatalog, { includeMembershipCodes: true });
    expect(discount(members, ID.codeTier)?.appliesToProductExternalIds).toEqual([
      ...tierKeys(ID.tierBasic),
      ...tierKeys(ID.tierPro),
    ]);
  });

  it("leaves memberships out of codes unless --include-membership-codes, then discounts every renewal", async () => {
    const p = await plan();
    // Codes of memberships only are skipped.
    for (const id of [ID.codeTier, ID.codeFull])
      expect(item(p, offerKey(id)).reason).toMatchObject({
        code: "discount_memberships_only",
        message: expect.stringContaining("--include-membership-codes"),
      });
    const universal = discount(p, ID.codeFixed)!.appliesToProductExternalIds!;
    for (const key of [productKey(ID.membership), ...tierKeys(ID.tierPro)])
      expect(universal).not.toContain(key);

    const members = await plan(emptyCatalog, { includeMembershipCodes: true });
    expect(discount(members, ID.codePercent)).toMatchObject({
      duration: "forever",
      appliesToProductExternalIds: [productKey(ID.oneTime), productKey(ID.membership)],
    });
    expect(codes(members, offerKey(ID.codePercent))).toEqual([
      "discount_duration_assumed",
      "discount_limits_unknown",
    ]);
    expect(discount(members, ID.codeFixed)?.appliesToProductExternalIds).toEqual(
      expect.arrayContaining([productKey(ID.membership), ...tierKeys(ID.tierPro)]),
    );
    // A code of one-time products only says nothing about memberships.
    expect(codes(members, offerKey(ID.codeVariant))).toEqual(["discount_limits_unknown"]);
  });

  it("attaches a product's files to every product made from it, uploaded once", async () => {
    const p = await plan();
    const keys = [...tierKeys(ID.tierBasic), ...tierKeys(ID.tierPro)];
    for (const key of keys)
      expect(bodyOf(p, key)?.features).toEqual([
        {
          type: "file",
          externalId: fileKey(ID.fileGuide),
          description: "guide.pdf",
          file: { files: [{ id: `upload:${fileKey(ID.fileGuide)}` }] },
        },
      ]);
    expect(p.requests.filter((r) => r.key === fileKey(ID.fileGuide))).toEqual([
      expect.objectContaining({ type: "upload_file", sourceFileId: ID.fileGuide }),
    ]);
    expect(p.report.items.filter((i) => i.key === fileKey(ID.fileGuide))).toEqual([
      expect.objectContaining({
        action: "create",
        source: expect.objectContaining({ product_id: ID.tiered }),
      }),
    ]);
  });

  describe("with content per option", () => {
    const file = (id: string, name: string) => ({
      id,
      name,
      size: FILE_BYTES.length,
      filetype: name.split(".").pop(),
      filegroup: "archive",
      stream_only: false,
    });
    const embed = (id: string) => ({ type: "fileEmbed", attrs: { id, uid: `u-${id}` } });
    const page = (...content: unknown[]) => ({
      title: "Download",
      description: { type: "doc", content },
    });
    /** The Font product with a file per option, and one no option embeds. */
    const fontDocs = (pages: Record<string, unknown[]>, shared = false) => {
      const docs = gumroadDocs();
      docs.files[ID.variant] = [
        file(ID.filePersonal, "personal.zip"),
        file(ID.fileCommercial, "commercial.zip"),
        file(ID.fileExtras, "extras.zip"),
      ];
      docs.optionContent[ID.variant] = { shared, pages };
      return docs;
    };
    const fileIds = (p: MigrationPlan, key: string) =>
      (bodyOf(p, key)?.features ?? []).map((f) => f.externalId);

    it("attaches to each option only the files its own content embeds, nested or not", async () => {
      const docs = fontDocs({
        Personal: [page({ type: "fileEmbedGroup", content: [embed(ID.filePersonal)] })],
        Commercial: [
          page(
            embed(ID.filePersonal),
            {
              type: "bulletList",
              content: [{ type: "listItem", content: [embed(ID.fileCommercial)] }],
            },
            // Gumroad doesn't look for file embeds in a paragraph.
            { type: "paragraph", content: [embed(ID.fileExtras)] },
          ),
        ],
      });
      const { objects } = await gumroadObjects(docs);
      const p = fromGumroad(objects, emptyCatalog, { now: NOW });
      expect(fileIds(p, variantKey(ID.optionPersonal))).toEqual([fileKey(ID.filePersonal)]);
      expect(fileIds(p, variantKey(ID.optionCommercial))).toEqual([
        fileKey(ID.filePersonal),
        fileKey(ID.fileCommercial),
      ]);
      // Each file is uploaded once; one no buyer gets isn't copied.
      expect(p.requests.filter((r) => r.type === "upload_file").map((r) => r.key)).toEqual(
        expect.arrayContaining([fileKey(ID.filePersonal), fileKey(ID.fileCommercial)]),
      );
      expect(p.requests.filter((r) => r.key === fileKey(ID.filePersonal))).toHaveLength(1);
      expect(p.requests.some((r) => r.key === fileKey(ID.fileExtras))).toBe(false);
      expect(item(p, fileKey(ID.fileExtras))).toMatchObject({
        action: "skip",
        reason: { code: "file_not_delivered" },
      });
      for (const key of [variantKey(ID.optionPersonal), variantKey(ID.optionCommercial)]) {
        expect(codes(p, key)).toContain("rich_content_not_migrated");
        expect(codes(p, key)).not.toContain("option_files_unknown");
      }
    });

    it("gives an option whose content embeds no file none, with a warning, and never guesses", async () => {
      const docs = fontDocs({
        Personal: [page({ type: "paragraph", content: [{ type: "text", text: "Thanks!" }] })],
        Commercial: [page(embed(ID.fileCommercial))],
      });
      const { objects } = await gumroadObjects(docs);
      const p = fromGumroad(objects, emptyCatalog, { now: NOW });
      expect(bodyOf(p, variantKey(ID.optionPersonal))?.features).toBeUndefined();
      expect(item(p, variantKey(ID.optionPersonal)).warnings).toContainEqual(
        expect.objectContaining({
          code: "option_files_unknown",
          message: expect.stringContaining('"Personal"'),
        }),
      );
      expect(fileIds(p, variantKey(ID.optionCommercial))).toEqual([fileKey(ID.fileCommercial)]);
      expect(item(p, fileKey(ID.filePersonal)).reason?.code).toBe("file_not_delivered");
    });

    it("treats option pages as per-option content even when Gumroad's flag says shared", async () => {
      // Gumroad answers an option's pages only when buyers get them.
      const docs = fontDocs({ Personal: [page(embed(ID.filePersonal))], Commercial: [] }, true);
      const { objects } = await gumroadObjects(docs);
      const p = fromGumroad(objects, emptyCatalog, { now: NOW });
      expect(fileIds(p, variantKey(ID.optionPersonal))).toEqual([fileKey(ID.filePersonal)]);
      expect(codes(p, variantKey(ID.optionCommercial))).toContain("option_files_unknown");
    });

    it("attaches every file to every option when the options share the product's content", async () => {
      const docs = fontDocs({}, true);
      const { objects } = await gumroadObjects(docs);
      const p = fromGumroad(objects, emptyCatalog, { now: NOW });
      const all = [ID.filePersonal, ID.fileCommercial, ID.fileExtras].map(fileKey);
      expect(fileIds(p, variantKey(ID.optionPersonal))).toEqual(all);
      expect(fileIds(p, variantKey(ID.optionCommercial))).toEqual(all);
    });

    it("attaches only the embedded files when the product's own content embeds some", async () => {
      const docs = gumroadDocs();
      docs.richContent[ID.oneTime] = [page(embed(ID.fileZip))];
      docs.files[ID.oneTime].push(file(ID.fileExtras, "extras.zip"));
      const { objects } = await gumroadObjects(docs);
      const p = fromGumroad(objects, emptyCatalog, { now: NOW });
      expect(fileIds(p, productKey(ID.oneTime))).toEqual([fileKey(ID.fileZip)]);
      expect(item(p, fileKey(ID.fileExtras)).reason?.code).toBe("file_not_delivered");
    });
  });

  it("makes a 100% code repeating, and skips scheduled, minimum-amount and unmigrated-product codes", async () => {
    const p = await plan(emptyCatalog, { includeMembershipCodes: true });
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
  it.each([false, true])(
    "writes everything, uploads the file once, and finds everything unchanged on a second run (membership codes: %s)",
    async (includeMembershipCodes) => {
      const creem = fakeCreem();
      const first = await migrate(creem, { includeMembershipCodes });
      expect(first.report.summary.failed).toBe(0);
      expect(item({ report: first.report }, fileKey(ID.fileZip)).status).toBe("done");
      expect(item({ report: first.report }, fileKey(ID.fileGuide)).status).toBe("done");
      expect(first.slotPosts.map((s) => s.file.toString())).toEqual([
        FILE_BYTES.toString(),
        FILE_BYTES.toString(),
      ]);
      const group = creem.state.productGroups.find((g) => g.external_id === productKey(ID.tiered));
      expect(group?.products.map((m: { external_id: string }) => m.external_id)).toEqual([
        variantKey(ID.tierBasic, "monthly"),
        variantKey(ID.tierPro, "monthly"),
        variantKey(ID.tierBasic, "yearly"),
        variantKey(ID.tierPro, "yearly"),
      ]);
      // The four tier products hold the one uploaded copy of the guide.
      const guideIds = creem.state.products
        .filter((p) => p.external_id?.startsWith("gumroad_variant_Tv-"))
        .map((p) => p.features[0].file.files[0].id);
      expect(guideIds).toHaveLength(4);
      expect(new Set(guideIds).size).toBe(1);
      const writes = creem.writes().length;
      const second = await migrate(creem, { includeMembershipCodes });
      const planned = second.checked.report.items.filter((i) => i.action !== "skip");
      expect(planned.length).toBeGreaterThan(0);
      expect(planned.filter((i) => i.action !== "unchanged")).toEqual([]);
      expect(planned.filter((i) => i.kind === "product_group").map((i) => i.key)).toEqual([
        productKey(ID.tiered),
      ]);
      expect(second.slotPosts).toEqual([]);
      expect(creem.writes()).toHaveLength(writes);
    },
  );

  it("clamps a discount's max_redemptions to Creem's redeem_count when both stores exhaust the limit", async () => {
    const creem = fakeCreem();
    await migrate(creem);
    const stored = creem.state.discounts.find((d) => d.external_id === offerKey(ID.codePercent))!;
    expect(stored.max_redemptions).toBe(60);
    stored.redeem_count = 40;
    const docs = gumroadDocs();
    for (const list of [docs.codes[ID.oneTime], docs.codes[ID.membership]]) {
      const code = list.find((c) => c.id === ID.codePercent);
      if (code) code.times_used = 70;
    }

    const second = await migrate(creem, { docs });
    expect(item(second.checked, offerKey(ID.codePercent)).error).toBeNull();
    expect(item({ report: second.report }, offerKey(ID.codePercent))).toMatchObject({
      status: "done",
    });
    expect(item({ report: second.report }, offerKey(ID.codePercent)).warnings).toContainEqual({
      code: "discount_redemptions_exhausted",
      message:
        "Gumroad and Creem together used the redemption limit, so the Creem limit becomes its 40 redemptions so far and the code can't be redeemed again.",
    });
    expect(stored.max_redemptions).toBe(40);

    const writes = creem.writes().length;
    const third = await migrate(creem, { docs });
    expect(item(third.checked, offerKey(ID.codePercent)).action).toBe("unchanged");
    expect(creem.writes()).toHaveLength(writes);
  });
});

describe("fromGumroad when a stored product's billing period changes", () => {
  it("puts the product back on a stored repeating discount in the same run", async () => {
    const creem = fakeCreem();
    await migrate(creem, { includeMembershipCodes: true });
    // In Creem, the merchant made the code repeating and the membership yearly.
    const stored = creem.state.discounts.find((d) => d.external_id === offerKey(ID.codePercent))!;
    const membership = creem.state.products.find(
      (p) => p.external_id === productKey(ID.membership),
    )!;
    Object.assign(stored, { duration: "repeating", duration_in_months: 3 });
    membership.billing_period = "every-year";
    const listed = [...stored.applies_to_products];
    expect(listed).toContain(membership.id);

    const second = await migrate(creem, { includeMembershipCodes: true });
    expect(second.report.summary.failed).toBe(0);
    expect(membership.billing_period).toBe("every-month");
    expect(stored.duration).toBe("forever");
    expect([...stored.applies_to_products].sort()).toEqual(listed.sort());

    const third = await migrate(creem, { includeMembershipCodes: true });
    const planned = third.checked.report.items.filter((i) => i.action !== "skip");
    expect(planned.filter((i) => i.action !== "unchanged")).toEqual([]);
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

  it("--include-membership-codes applies codes to memberships", async () => {
    const { h } = setup();
    const without = JSON.parse((await h.run(["--json", ...base])).stdout);
    const tier = (report: { items: { key: string; action: string }[] }) =>
      report.items.find((i) => i.key === offerKey(ID.codeTier))?.action;
    expect(tier(without)).toBe("skip");
    const r = await h.run(["--json", ...base, "--include-membership-codes"]);
    expect(r.code, r.stderr).toBe(0);
    expect(tier(JSON.parse(r.stdout))).toBe("create");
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
