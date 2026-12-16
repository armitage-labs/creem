import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  LS_STORE_ID,
  fakeCreem,
  lemonSqueezyDocs,
  lemonSqueezyFetch,
  productJson,
} from "./migrate-fixtures";
import { checkMigration, executeMigration } from "../src/lib/migration/writer";
import {
  LemonSqueezyClient,
  fetchLemonSqueezyCatalog,
} from "../src/lib/migration/lemon-squeezy/source";
import { fromLemonSqueezy, type MigrationPlan } from "../src/lib/migration/lemon-squeezy/map";
import { readCreemCatalog } from "../src/lib/migration/catalog";
import type { MigrationReport } from "../src/lib/migration/report";

/**
 * ENG-3472: Lemon Squeezy counts a repeating discount in months
 * (`duration_in_months`, "years x 12" for a yearly subscription); Creem's
 * checkout counts the same field in billing cycles of the product bought.
 */
const NOW = new Date("2026-11-19T12:00:00.000Z");
const emptyCatalog = { products: [], productGroups: [], discounts: [] };
/** Two monthly variants, a yearly one, a weekly one and a one-time one of the fixtures. */
const M1 = "752120";
const M2 = "910004";
const Y = "365902";
const W = "910006";
const O = "910007";
const key = (id: string) => `ls_variant_${id}`;
const LAUNCH = "ls_discount_930001";

let downloadDir = "";
beforeEach(() => {
  downloadDir = mkdtempSync(join(tmpdir(), "creem-ls-repeating-"));
});
afterEach(() => {
  rmSync(downloadDir, { recursive: true, force: true });
});

type Docs = ReturnType<typeof lemonSqueezyDocs>;

/** The fixtures with LAUNCH20 repeating for `months` months, limited to the given variants. */
function repeating(months: number, variantIds: string[], change?: (d: Docs) => void): Docs {
  const docs = lemonSqueezyDocs();
  change?.(docs);
  const launch = docs.discounts.data.find((d: any) => d.id === "930001");
  launch.attributes.duration_in_months = months;
  launch.attributes.is_limited_to_products = true;
  launch.relationships.variants.data = variantIds.map((id) => ({ type: "variants", id }));
  return docs;
}

/** Bills the variant `variantId` every `interval`, in its price model too. */
function billedEvery(docs: Docs, variantId: string, interval: string) {
  for (const doc of docs.variants.values()) {
    for (const v of doc.data)
      if (v.id === variantId) Object.assign(v.attributes, { interval, interval_count: 1 });
    for (const price of doc.included ?? [])
      if (price.type === "prices" && String(price.attributes.variant_id) === variantId)
        Object.assign(price.attributes, {
          renewal_interval_unit: interval,
          renewal_interval_quantity: 1,
        });
  }
}

async function objectsOf(docs: Docs) {
  const ls = lemonSqueezyFetch(docs);
  const client = new LemonSqueezyClient("ls_fixture_key", { fetch: ls.fetcher, delayMs: 0 });
  const { objects } = await fetchLemonSqueezyCatalog(client, {
    storeId: LS_STORE_ID,
    excludeDiscounts: false,
    downloadDir,
  });
  return objects;
}

const planWith = async (docs: Docs) =>
  fromLemonSqueezy(await objectsOf(docs), emptyCatalog, { now: NOW });

/** What the command does: plan, check, and write unless the check refused an item (or with `force`). */
async function migrate(
  creem: ReturnType<typeof fakeCreem>,
  docs: Docs,
  options: { force?: boolean } = {},
): Promise<{ plan: MigrationPlan; checked: MigrationPlan; report?: MigrationReport }> {
  const objects = await objectsOf(docs);
  const plan = fromLemonSqueezy(objects, await readCreemCatalog(creem.client), { now: NOW });
  const checked = await checkMigration(creem.client, plan, {});
  if (checked.report.items.some((i) => i.status === "failed") && !options.force)
    return { plan, checked };
  const report = await executeMigration(creem.client, checked, {
    files: objects.fileDigests,
    fetch: lemonSqueezyFetch().fetcher,
    delayMs: 0,
    force: options.force,
  });
  return { plan, checked, report };
}

const item = (p: { report: MigrationReport }, k: string) =>
  p.report.items.find((i) => i.key === k)!;
const discountBody = (p: MigrationPlan) => {
  const r = p.requests.find((x) => x.key === LAUNCH && x.type === "upsert_discount");
  return r?.type === "upsert_discount" ? r.request.createDiscountRequestEntity : undefined;
};
const narrowed = (p: { report: MigrationReport }) =>
  item(p, LAUNCH).warnings.find((w) => w.code === "discount_products_narrowed");
const storedLaunch = (creem: ReturnType<typeof fakeCreem>) =>
  creem.state.discounts.find((d) => d.external_id === LAUNCH)!;
const productId = (creem: ReturnType<typeof fakeCreem>, k: string) =>
  creem.state.products.find((p) => p.external_id === k)!.id;
const keysOn = (creem: ReturnType<typeof fakeCreem>) =>
  storedLaunch(creem).applies_to_products.map(
    (id: string) => creem.state.products.find((p) => p.id === id)?.external_id ?? id,
  );

describe("ENG-3472: a Lemon Squeezy repeating discount counts billing cycles in Creem", () => {
  it("sends 3 months on a monthly variant as 3 cycles", async () => {
    const p = await planWith(repeating(3, [M1]));
    expect(discountBody(p)).toMatchObject({
      duration: "repeating",
      durationInMonths: 3,
      appliesToProductExternalIds: [key(M1)],
    });
    expect(narrowed(p)).toBeUndefined();
  });

  it.each([
    [3, 1],
    [12, 1],
    [13, 2],
    [24, 2],
  ])(
    "sends %i months on a yearly variant as %i cycle(s): every yearly charge that starts within them",
    async (months, cycles) => {
      const p = await planWith(repeating(months, [Y]));
      expect(discountBody(p)).toMatchObject({
        durationInMonths: cycles,
        appliesToProductExternalIds: [key(Y)],
      });
      expect(narrowed(p)).toBeUndefined();
    },
  );

  it("skips a discount whose variants are all billed in weeks or days", async () => {
    const p = await planWith(repeating(3, [W]));
    expect(p.requests.filter((r) => r.key === LAUNCH)).toEqual([]);
    expect(item(p, LAUNCH)).toMatchObject({
      action: "skip",
      reason: { code: "duration_unsupported", message: expect.stringContaining("billing cycles") },
    });
  });

  it("narrows 12 months on monthly and yearly variants to the larger group, and names the rest", async () => {
    const p = await planWith(repeating(12, [M1, M2, Y]));
    expect(discountBody(p)).toMatchObject({
      durationInMonths: 12,
      appliesToProductExternalIds: [key(M1), key(M2)],
    });
    expect(narrowed(p)?.message).toBe(
      `Creem counts a repeating discount in billing cycles, not months: it lasts 12 billing cycles, the ones that start within Lemon Squeezy's 12 months on the products it keeps. It doesn't apply to: ${key(Y)} (12 months are 1 billing cycle of 12 months).`,
    );
  });

  it("keeps the yearly variants when they are the larger group", async () => {
    const p = await planWith(repeating(12, [M1, M2, Y], (d) => billedEvery(d, M2, "year")));
    expect(discountBody(p)).toMatchObject({
      durationInMonths: 1,
      appliesToProductExternalIds: [key(M2), key(Y)],
    });
    expect(narrowed(p)?.message).toContain(key(M1));
    expect(narrowed(p)?.message).toContain("lasts 1 billing cycle,");
  });

  it("keeps the monthly variant on a tie", async () => {
    const p = await planWith(repeating(12, [Y, M1]));
    expect(discountBody(p)).toMatchObject({
      durationInMonths: 12,
      appliesToProductExternalIds: [key(M1)],
    });
    expect(narrowed(p)?.message).toContain(key(Y));
  });

  it("keeps a one-time variant next to the group it keeps", async () => {
    const p = await planWith(repeating(3, [O, Y]));
    expect(discountBody(p)).toMatchObject({
      durationInMonths: 1,
      appliesToProductExternalIds: [key(O), key(Y)],
    });
    expect(narrowed(p)).toBeUndefined();
  });

  it("keeps only a one-time variant, and says so without cycles of the products it keeps", async () => {
    const p = await planWith(repeating(3, [O, W]));
    expect(discountBody(p)).toMatchObject({ appliesToProductExternalIds: [key(O)] });
    const message = narrowed(p)!.message;
    expect(message).toContain(`${key(W)} (not billed in whole months)`);
    expect(message).toContain("of Lemon Squeezy's products");
    expect(message).not.toMatch(/lasts \d+/);
  });

  it("narrows a discount for every product to the largest group", async () => {
    const p = await planWith(lemonSqueezyDocs());
    expect(discountBody(p)).toMatchObject({
      durationInMonths: 3,
      appliesToProductExternalIds: [
        key(M1),
        "ls_variant_910001",
        "ls_variant_910003",
        key(M2),
        key(O),
      ],
    });
    expect(narrowed(p)?.message).toContain(`${key(Y)} (3 months are 1 billing cycle of 12 months)`);
    expect(narrowed(p)?.message).toContain(`${key(W)} (not billed in whole months)`);
  });
});

describe("ENG-3472: a stored Lemon Squeezy discount gets the cycle count", () => {
  it("finds a narrowed discount unchanged on a second run", async () => {
    const docs = repeating(12, [M1, M2, Y]);
    const creem = fakeCreem();
    await migrate(creem, docs);
    const writes = creem.writes().length;
    const { checked } = await migrate(creem, docs);
    expect(item(checked, LAUNCH).action).toBe("unchanged");
    expect(creem.writes()).toHaveLength(writes);
  });

  it("updates the months a released version stored as cycles", async () => {
    const docs = repeating(3, [Y]);
    const creem = fakeCreem();
    await migrate(creem, docs);
    // What the released migrator wrote: Lemon Squeezy's months as Creem's cycles.
    storedLaunch(creem).duration_in_months = 3;
    const { report } = await migrate(creem, docs);
    expect(item({ report: report! }, LAUNCH)).toMatchObject({
      action: "update",
      status: "done",
      changes: expect.arrayContaining(["duration_in_months"]),
    });
    expect(storedLaunch(creem).duration_in_months).toBe(1);
  });

  it("fails the update of a redeemed discount, and writes nothing", async () => {
    const docs = repeating(3, [Y]);
    const creem = fakeCreem();
    await migrate(creem, docs);
    Object.assign(storedLaunch(creem), { duration_in_months: 3, redeem_count: 1 });
    const { checked, report } = await migrate(creem, docs);
    expect(report).toBeUndefined();
    expect(item(checked, LAUNCH)).toMatchObject({
      status: "failed",
      error: { code: "discount_redeemed", status: 409 },
    });
    expect(storedLaunch(creem).duration_in_months).toBe(3);
  });

  it("keeps a redeemed discount's count on the variants it fits, and says how to get the new count", async () => {
    const docs = repeating(12, [M1, M2, Y], (d) => billedEvery(d, M2, "year"));
    const creem = fakeCreem();
    await migrate(creem, docs);
    // What an earlier release stored: the months as the count, on every variant; then a buyer redeemed it.
    Object.assign(storedLaunch(creem), {
      duration_in_months: 12,
      applies_to_products: [M1, M2, Y].map((v) => productId(creem, key(v))),
      redeem_count: 1,
    });
    const { checked, report } = await migrate(creem, docs);
    expect(item(checked, LAUNCH).status).toBe("pending");
    expect(item({ report: report! }, LAUNCH).status).toBe("done");
    expect(storedLaunch(creem).duration_in_months).toBe(12);
    expect(keysOn(creem)).toEqual([key(M1)]);
    const warnings = item({ report: report! }, LAUNCH).warnings;
    expect(warnings).toContainEqual({
      code: "discount_count_kept",
      message: expect.stringMatching(
        /has been redeemed, so its 12 billing cycles can't change to 1 billing cycle .*create a new discount code/,
      ),
    });
    expect(narrowed({ report: report! })?.message).toContain("it lasts 12 billing cycles");
    expect(narrowed({ report: report! })?.message).toContain(
      `${key(M2)} (12 months are 1 billing cycle of 12 months)`,
    );
    expect(narrowed({ report: report! })?.message).toContain(key(Y));
  });

  it("takes no variant off a redeemed discount whose update Creem refuses, also with --force", async () => {
    const docs = repeating(3, [Y]);
    const creem = fakeCreem();
    await migrate(creem, docs);
    // 3 cycles, from an earlier release, on the yearly variant and on M1, which 3 cycles fit.
    Object.assign(storedLaunch(creem), {
      duration_in_months: 3,
      applies_to_products: [Y, M1].map((v) => productId(creem, key(v))),
      redeem_count: 1,
    });
    const before = creem.writes().length;
    const { plan, report } = await migrate(creem, docs, { force: true });
    expect(plan.requests.find((r) => r.type === "detach_discount_products")).toBeUndefined();
    expect(item({ report: report! }, LAUNCH)).toMatchObject({
      status: "failed",
      error: { code: "discount_redeemed", hint: expect.stringContaining("new discount code") },
    });
    expect(creem.writes().slice(before)).toEqual([]);
    expect(keysOn(creem)).toEqual([key(Y), key(M1)]);
  });

  it("takes a keyed variant the count doesn't fit off a stored discount, before the discount's write", async () => {
    const docs = repeating(12, [M1, M2, Y]);
    const creem = fakeCreem();
    await migrate(creem, docs);
    storedLaunch(creem).applies_to_products.push(productId(creem, key(Y)));
    const { plan, report } = await migrate(creem, docs);
    expect(plan.requests.find((r) => r.type === "detach_discount_products")).toMatchObject({
      key: LAUNCH,
      removed: [key(Y)],
    });
    expect(item({ report: report! }, LAUNCH)).toMatchObject({ action: "update", status: "done" });
    expect(keysOn(creem)).toEqual([key(M1), key(M2)]);
    expect(storedLaunch(creem).duration_in_months).toBe(12);
    expect(narrowed({ report: report! })?.message).toContain(key(Y));
  });

  it.each([
    ["without a key", null],
    ["with a key of its own", "merchant_yearly"],
  ])(
    "keeps a product the merchant added in Creem %s, and warns when its cycles give another count",
    async (_, externalId) => {
      const docs = repeating(12, [M1]);
      const creem = fakeCreem();
      await migrate(creem, docs);
      creem.state.products.push(
        productJson("prod_merchant_yearly", {
          billing_type: "recurring",
          billing_period: "every-year",
          external_id: externalId,
        }),
      );
      storedLaunch(creem).applies_to_products.push("prod_merchant_yearly");
      const { report } = await migrate(creem, docs);
      expect(storedLaunch(creem).applies_to_products).toContain("prod_merchant_yearly");
      expect(item({ report: report! }, LAUNCH).warnings).toContainEqual({
        code: "discount_product_kept",
        message: expect.stringMatching(
          /^The discount lasts 12 billing cycles in Creem, which isn't Lemon Squeezy's 12 months on prod_merchant_yearly \(12 months are 1 billing cycle of 12 months\)\./,
        ),
      });
    },
  );

  it("writes the discount on its other variants when a new one-time variant failed: its one payment doesn't set the count", async () => {
    const creem = fakeCreem();
    creem.fail(
      (c) =>
        c.path.startsWith("/v1/products") &&
        c.dryRun !== true &&
        c.method !== "GET" &&
        c.body?.external_id === key(O),
      422,
      { code: "invalid_request", message: "Refused." },
    );
    const { report } = await migrate(creem, repeating(3, [M1, O]), { force: true });
    expect(item({ report: report! }, key(O)).status).toBe("failed");
    expect(item({ report: report! }, LAUNCH)).toMatchObject({ status: "done" });
    expect(item({ report: report! }, LAUNCH).warnings).toContainEqual({
      code: "product_not_written",
      message: expect.stringContaining(key(O)),
    });
    expect(keysOn(creem)).toEqual([key(M1)]);
    expect(storedLaunch(creem).duration_in_months).toBe(3);
  });

  it("doesn't write a stored discount's new count when none of the variants it names was written", async () => {
    const creem = fakeCreem();
    creem.fail(
      (c) =>
        c.path.startsWith("/v1/products") &&
        c.dryRun !== true &&
        c.method !== "GET" &&
        c.body?.external_id === key(O),
      422,
      { code: "invalid_request", message: "Refused." },
    );
    // Run 1: 12 months on the yearly variant, 1 cycle; the one-time variant fails.
    await migrate(creem, repeating(12, [Y, O]), { force: true });
    expect(storedLaunch(creem).duration_in_months).toBe(1);
    // Run 2: the discount names the one-time variant only, which fails again.
    const { report } = await migrate(creem, repeating(12, [O]), { force: true });
    expect(storedLaunch(creem).duration_in_months).toBe(1);
    expect(keysOn(creem)).toEqual([key(Y)]);
    expect(item({ report: report! }, LAUNCH)).toMatchObject({
      status: "failed",
      error: { code: "dependency_failed" },
    });
  });

  it("keeps a redeemed discount's count when only a one-time variant fits it", async () => {
    const creem = fakeCreem();
    await migrate(creem, repeating(3, [M1]));
    storedLaunch(creem).redeem_count = 1;
    // Now the yearly variant (1 cycle) and the one-time one, which fits any count.
    const { checked, report } = await migrate(creem, repeating(3, [Y, O]));
    expect(item(checked, LAUNCH).status).toBe("pending");
    expect(item({ report: report! }, LAUNCH).status).toBe("done");
    expect(storedLaunch(creem).duration_in_months).toBe(3);
    expect(keysOn(creem)).toContain(key(O));
    expect(keysOn(creem)).not.toContain(key(Y));
  });

  it("doesn't write the discount when the variant whose period it counts failed to create", async () => {
    const creem = fakeCreem();
    creem.fail(
      (c) =>
        c.path.startsWith("/v1/products") &&
        c.dryRun !== true &&
        c.method !== "GET" &&
        c.body?.external_id === key(M1),
      422,
      { code: "invalid_request", message: "Refused." },
    );
    const { report } = await migrate(creem, repeating(3, [M1]), { force: true });
    expect(item({ report: report! }, key(M1)).status).toBe("failed");
    expect(item({ report: report! }, LAUNCH)).toMatchObject({
      status: "failed",
      error: { code: "dependency_failed", message: expect.stringContaining(key(M1)) },
    });
    expect(creem.state.discounts.find((d) => d.external_id === LAUNCH)).toBeUndefined();
  });
});

describe("ENG-3472: a Lemon Squeezy variant's period change leaves stored repeating discounts first", () => {
  it("takes the variant off before its period changes, when the new count no longer fits it", async () => {
    const creem = fakeCreem();
    await migrate(creem, repeating(3, [M1, M2]));
    const from = creem.writes().length;
    const { report } = await migrate(
      creem,
      repeating(3, [M1, M2], (d) => billedEvery(d, M2, "year")),
    );
    expect(item({ report: report! }, key(M2))).toMatchObject({ status: "done" });
    expect(keysOn(creem)).toEqual([key(M1)]);
    const writes = creem.writes().slice(from);
    const removal = writes.findIndex(
      (c) => c.method === "PATCH" && c.path.startsWith("/v1/discounts/"),
    );
    const period = writes.findIndex(
      (c) => c.path.startsWith("/v1/products") && c.body?.external_id === key(M2),
    );
    expect(removal).toBeGreaterThanOrEqual(0);
    expect(removal).toBeLessThan(period);
  });

  it("takes the variant off a stored discount Lemon Squeezy no longer sells before its period changes", async () => {
    const creem = fakeCreem();
    await migrate(creem, repeating(3, [M1, M2]));
    const docs = repeating(3, [M1, M2], (d) => billedEvery(d, M2, "year"));
    docs.discounts.data.find((d: any) => d.id === "930001").attributes.status = "draft";
    const { plan, report } = await migrate(creem, docs);
    const removal = plan.requests.find((r) => r.type === "detach_discount_products");
    expect(removal).toMatchObject({ removed: [key(M2)] });
    const write = plan.requests.find((r) => r.key === key(M2))!;
    expect("dependsOn" in write && write.dependsOn).toContain(removal!.key);
    expect(item({ report: report! }, key(M2)).status).toBe("done");
    expect(keysOn(creem)).toEqual([key(M1)]);
    expect(storedLaunch(creem).duration_in_months).toBe(3);
  });
});

describe("ENG-3472: a 100% Lemon Squeezy discount forever", () => {
  it("becomes repeating for 1200 billing cycles, which Creem accepts, with a warning", async () => {
    const docs = repeating(12, [M1, Y]);
    const launch = docs.discounts.data.find((d: any) => d.id === "930001");
    Object.assign(launch.attributes, {
      amount_type: "percent",
      amount: 100,
      duration: "forever",
      duration_in_months: null,
    });
    const plan = await planWith(docs);
    expect(discountBody(plan)).toMatchObject({
      percentage: 100,
      duration: "repeating",
      durationInMonths: 1200,
      appliesToProductExternalIds: [key(M1), key(Y)],
    });
    expect(plan.report.items.find((i) => i.key === LAUNCH)!.warnings.map((w) => w.code)).toContain(
      "discount_forever_repeating",
    );
  });
});
