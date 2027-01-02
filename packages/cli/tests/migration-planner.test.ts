import { describe, expect, it } from "vitest";
import type {
  DiscountEntity,
  MeterApiResponseDto,
  ProductEntity,
  ProductGroupEntity,
} from "creem/models/components";
import { adoptionMatcher } from "../src/lib/migration/plan";
import {
  byKey,
  changedWrite,
  detachRequest,
  discountChanges,
  discountCreate,
  discountsWithCode,
  discountWrite,
  filePlanner,
  finishPlan,
  keepStored,
  meterWrite,
  outOfScope,
  planRun,
  plannedProductWrite,
  planMeters,
  productKeys,
  productLookalikes,
  productWrite,
  setFeatures,
  type Feature,
  type SourceFile,
} from "../src/lib/migration/planner";
import { issue } from "../src/lib/migration/plan";
import { newItem, type MigrationIssue, type MigrationItem } from "../src/lib/migration/report";

/** A run of the "Test" source; `changed` are the keys whose period it has changed. */
const run = (...changed: string[]) => {
  const made = planRun("Test");
  for (const key of changed) made.periodChanges.add(key);
  return made;
};

const product = (fields: Partial<ProductEntity> & { id: string }) =>
  ({
    externalId: null,
    name: fields.id,
    price: 1000,
    currency: "USD",
    billingType: "recurring",
    billingPeriod: "every-month",
    status: "active",
    features: [],
    ...fields,
  }) as unknown as ProductEntity;
const discount = (fields: Partial<DiscountEntity> & { id: string }) =>
  ({
    externalId: null,
    code: fields.id.toUpperCase(),
    name: fields.id,
    type: "percentage",
    percentage: 10,
    duration: "forever",
    status: "active",
    appliesToProducts: [],
    ...fields,
  }) as unknown as DiscountEntity;
const meter = (fields: Partial<MeterApiResponseDto> & { id: string }) =>
  ({
    externalId: null,
    name: fields.id,
    eventName: "api_call",
    aggregation: "count",
    unitLabel: "calls",
    status: "active",
    ...fields,
  }) as unknown as MeterApiResponseDto;
const item = (key: string, kind: MigrationItem["kind"] = "product", fields = {}) =>
  newItem({ kind, key, name: key, source: { type: kind, id: key }, action: "skip", ...fields });
const catalog = (fields: Partial<Parameters<typeof finishPlan>[0]> = {}) => ({
  products: [],
  productGroups: [],
  discounts: [],
  ...fields,
});

describe("lookups", () => {
  it("indexes keyed objects only", () => {
    const map = byKey([product({ id: "a", externalId: "k" }), product({ id: "b" })]);
    expect([...map]).toEqual([["k", expect.objectContaining({ id: "a" })]]);
  });

  it("offers same-name products: same billing type, then active, then closest price", () => {
    const products = [
      product({ id: "onetime", name: "Pro", billingType: "onetime", price: 1000 }),
      product({ id: "archived", name: "pro ", status: "archived", price: 1000 }),
      product({ id: "far", name: "PRO", price: 5000 }),
      product({ id: "near", name: "Pro", price: 1200 }),
      product({ id: "other", name: "Team", price: 1000 }),
    ];
    const ids = productLookalikes(products, {
      name: "Pro",
      billingType: "recurring",
      price: 1000,
    }).map((p) => p.id);
    expect(ids).toEqual(["near", "far", "archived", "onetime"]);
  });

  it("matches discount codes ignoring case, and none without a code", () => {
    const discounts = [discount({ id: "a", code: "SAVE10" }), discount({ id: "b", code: "X" })];
    expect(discountsWithCode(discounts, "save10").map((d) => d.id)).toEqual(["a"]);
    expect(discountsWithCode(discounts, undefined)).toEqual([]);
  });

  it("keys stored products by their key, or the one this run's adoption gives", () => {
    const keys = productKeys(
      [product({ id: "p1", externalId: "k1" }), product({ id: "p2" }), product({ id: "p3" })],
      [
        item("k2", "product", { action: "update", adopted_from: "p2" }),
        item("k3", "product", { adopted_from: "p3" }),
      ],
    );
    expect([...keys]).toEqual([
      ["p1", "k1"],
      ["p2", "k2"],
    ]);
  });
});

describe("writes", () => {
  it("adopts by PATCH, clears by PATCH, and upserts otherwise", () => {
    expect(
      productWrite("k", "p1", { name: "A" }, item("k", "product", { adopted_from: "p1" })),
    ).toEqual({
      type: "adopt_product",
      key: "k",
      request: { id: "p1", updateProductRequestEntity: { externalId: "k", name: "A" } },
    });
    expect(productWrite("k", "p1", { trialPeriodDays: null }, item("k"))).toEqual({
      type: "update_product",
      key: "k",
      request: { id: "p1", updateProductRequestEntity: { trialPeriodDays: null } },
    });
    expect(productWrite("k", "p1", { name: "A" }, item("k"))).toEqual({
      type: "upsert_product",
      key: "k",
      request: { createProductRequestEntity: { name: "A", externalId: "k" } },
    });
  });

  it("keeps a discount's dependsOn as given, also when empty", () => {
    expect(discountWrite("d", "c1", { name: "A" }, item("d", "discount"), [])).toEqual({
      type: "upsert_discount",
      key: "d",
      request: { createDiscountRequestEntity: { name: "A", externalId: "d" } },
      dependsOn: [],
    });
    expect(
      discountWrite("d", "c1", { maxRedemptions: null }, item("d", "discount")),
    ).not.toHaveProperty("dependsOn");
    expect(
      discountWrite("d", "c1", { maxRedemptions: null }, item("d", "discount"), ["k"]).type,
    ).toBe("update_discount");
  });

  it("leaves an object compared field by field unchanged without changes", () => {
    const unchanged = item("k", "product", { status: "pending" });
    expect(changedWrite(productWrite, "k", "p1", {}, [], unchanged)).toBeUndefined();
    expect(unchanged).toMatchObject({ action: "unchanged", status: null, changes: [] });

    const changed = item("k");
    const write = changedWrite(productWrite, "k", "p1", { name: "A" }, ["name"], changed);
    expect(write?.type).toBe("upsert_product");
    expect(changed).toMatchObject({ action: "update", status: "pending", changes: ["name"] });

    // An adoption is written without changes: it gives the key.
    const adopted = item("k", "product", { adopted_from: "p1" });
    expect(changedWrite(productWrite, "k", "p1", {}, [], adopted)?.type).toBe("adopt_product");
    expect(adopted.action).toBe("update");
  });

  it("creates a planned product, and sends it whole to a stored one", () => {
    const body = { externalId: "k", name: "A", price: 1000, billingType: "recurring" as const };
    const periods = run();

    const created = item("k");
    expect(plannedProductWrite(periods, "k", body, undefined, created)).toEqual({
      type: "upsert_product",
      key: "k",
      request: { createProductRequestEntity: body },
    });
    expect(created).toMatchObject({ action: "create", status: "pending", creem_id: null });

    const updated = item("k");
    const stored = product({ id: "p1", externalId: "k", billingPeriod: "every-year" });
    const write = plannedProductWrite(
      periods,
      "k",
      { ...body, billingPeriod: "every-month" },
      stored,
      updated,
    );
    expect(write.type).toBe("upsert_product");
    expect(updated).toMatchObject({ action: "update", status: "pending", creem_id: "p1" });
    expect([...periods.periodChanges]).toEqual(["k"]);
  });

  it("clears a stored trial the planned product drops, by PATCH", () => {
    const stored = product({ id: "p1", externalId: "k", trialPeriodDays: 7 });
    const write = plannedProductWrite(
      run(),
      "k",
      { externalId: "k", name: "A", billingType: "recurring", billingPeriod: "every-month" },
      stored,
      item("k"),
    );
    expect(write).toEqual({
      type: "update_product",
      key: "k",
      request: {
        id: "p1",
        updateProductRequestEntity: {
          name: "A",
          billingType: "recurring",
          billingPeriod: "every-month",
          trialPeriodDays: null,
        },
      },
    });
  });

  it("adopts a stored product with its key in one PATCH", () => {
    const write = plannedProductWrite(
      run(),
      "k",
      { externalId: "k", name: "A" },
      product({ id: "p1" }),
      item("k", "product", { adopted_from: "p1" }),
    );
    expect(write).toEqual({
      type: "adopt_product",
      key: "k",
      request: { id: "p1", updateProductRequestEntity: { externalId: "k", name: "A" } },
    });
  });

  it("skips a new discount whose code a stored one holds", () => {
    const taken = item("d", "discount");
    const stored = [discount({ id: "c1", code: "SAVE" })];
    expect(
      discountCreate(run(), "d", { code: "save", name: "S" }, "save", stored, taken),
    ).toBeUndefined();
    expect(taken.creem_id).toBe("c1");
    expect(taken.reason).toEqual(
      issue("code_taken", "Creem discount c1 already uses the code save."),
    );

    const created = item("d", "discount");
    expect(
      discountCreate(run(), "d", { code: "NEW", name: "N" }, "NEW", stored, created, ["k"]),
    ).toEqual({
      type: "upsert_discount",
      key: "d",
      request: { createDiscountRequestEntity: { code: "NEW", name: "N" } },
      dependsOn: ["k"],
    });
    expect(created).toMatchObject({ action: "create", status: "pending" });
  });

  it("checks the source's code, also one the body leaves to Creem", () => {
    const stored = [discount({ id: "c1", code: "" })];
    const empty = item("d", "discount");
    expect(discountCreate(run(), "d", { name: "S" }, "", stored, empty)).toBeUndefined();
    expect(empty.reason?.code).toBe("code_taken");
    const none = item("d", "discount");
    expect(discountCreate(run(), "d", { name: "S" }, undefined, stored, none)?.type).toBe(
      "upsert_discount",
    );
  });

  it("adopts a discount and clears its fields in one PATCH, keeping an empty dependsOn", () => {
    const existing = discount({ id: "c1", maxRedemptions: 5, appliesToProducts: [] });
    const { update } = discountChanges(
      run(),
      { externalId: "d", name: "N", appliesToProductExternalIds: [] },
      existing,
      [],
      new Map(),
      [],
    );
    const adopted = item("d", "discount", { adopted_from: "c1" });
    expect(discountWrite("d", "c1", update, adopted, [])).toEqual({
      type: "adopt_discount",
      key: "d",
      request: {
        id: "c1",
        updateDiscountRequestEntity: { externalId: "d", name: "N", maxRedemptions: null },
      },
      dependsOn: [],
    });
  });
});

describe("discount updates", () => {
  const keys = new Map([
    ["p1", "k1"],
    ["p2", "k2"],
    ["p3", "k3"],
  ]);

  it("adds the missing products by key and sends the stored ones it keeps", () => {
    const existing = discount({ id: "c1", appliesToProducts: ["p1", "p2"] });
    const { update, missing } = discountChanges(
      run(),
      { externalId: "d", name: "N", appliesToProductExternalIds: ["k1", "k3"] },
      existing,
      ["p1", "p2"],
      keys,
      [],
    );
    expect(missing).toEqual(["k3"]);
    expect(update).toEqual({
      name: "N",
      appliesToProducts: ["p1", "p2"],
      appliesToProductExternalIds: ["k3"],
    });
  });

  it("sends the set when it narrows, or a stored product's period changes", () => {
    const existing = discount({
      id: "c1",
      duration: "repeating",
      appliesToProducts: ["p1", "p2"],
    });
    const body = { name: "N", appliesToProductExternalIds: ["k1"] };
    expect(discountChanges(run(), body, existing, ["p1"], keys, []).update).toEqual({
      name: "N",
      appliesToProducts: ["p1"],
    });
    expect(discountChanges(run(), body, existing, ["p1", "p2"], keys, []).update).toEqual({
      name: "N",
    });
    expect(discountChanges(run("k2"), body, existing, ["p1", "p2"], keys, []).update).toEqual({
      name: "N",
      appliesToProducts: ["p1", "p2"],
    });
  });

  it("clears a limit and an end date the body drops", () => {
    const existing = discount({
      id: "c1",
      maxRedemptions: 5,
      expiryDate: new Date("2030-01-01"),
    });
    expect(discountChanges(run(), { name: "N" }, existing, [], keys, []).update).toEqual({
      name: "N",
      maxRedemptions: null,
      expiryDate: null,
    });
  });

  it("clamps maxRedemptions to existing redeemCount and warns with the run's names", () => {
    const existing = discount({ id: "c1", maxRedemptions: 10, redeemCount: 8 });
    const body = { name: "N", maxRedemptions: 5 };
    const warnings: MigrationIssue[] = [];
    const { update } = discountChanges(run(), body, existing, [], keys, warnings);
    expect(update.maxRedemptions).toBe(8);
    expect(body.maxRedemptions).toBe(5);
    expect(warnings).toEqual([
      issue(
        "discount_redemptions_exhausted",
        "Test and Creem together used the redemption limit, so the Creem limit becomes its 8 redemptions so far and the code can't be redeemed again.",
      ),
    ]);

    const dodoWarnings: MigrationIssue[] = [];
    const dodo = discountChanges(
      planRun("Dodo Payments", { creem: "CREEM" }),
      { name: "N", maxRedemptions: 4 },
      discount({ id: "c2", maxRedemptions: 10, redeemCount: 6 }),
      [],
      keys,
      dodoWarnings,
    );
    expect(dodo.update.maxRedemptions).toBe(6);
    expect(dodoWarnings).toEqual([
      issue(
        "discount_redemptions_exhausted",
        "Dodo Payments and CREEM together used the redemption limit, so the CREEM limit becomes its 6 redemptions so far and the code can't be redeemed again.",
      ),
    ]);
  });

  it("leaves maxRedemptions alone when at or above redeemCount, and clears it when dropped", () => {
    const eqWarnings: MigrationIssue[] = [];
    expect(
      discountChanges(
        run(),
        { name: "N", maxRedemptions: 8 },
        discount({ id: "c1", maxRedemptions: 10, redeemCount: 8 }),
        [],
        keys,
        eqWarnings,
      ).update.maxRedemptions,
    ).toBe(8);
    expect(eqWarnings).toEqual([]);

    const gtWarnings: MigrationIssue[] = [];
    expect(
      discountChanges(
        run(),
        { name: "N", maxRedemptions: 10 },
        discount({ id: "c1", maxRedemptions: 10, redeemCount: 8 }),
        [],
        keys,
        gtWarnings,
      ).update.maxRedemptions,
    ).toBe(10);
    expect(gtWarnings).toEqual([]);

    const clearWarnings: MigrationIssue[] = [];
    expect(
      discountChanges(
        run(),
        { name: "N" },
        discount({ id: "c1", maxRedemptions: 10, redeemCount: 8 }),
        [],
        keys,
        clearWarnings,
      ).update.maxRedemptions,
    ).toBeNull();
    expect(clearWarnings).toEqual([]);

    const defaultWarnings: MigrationIssue[] = [];
    expect(
      discountChanges(
        run(),
        { name: "N", maxRedemptions: 5 },
        discount({ id: "c1", maxRedemptions: 10 }),
        [],
        keys,
        defaultWarnings,
      ).update.maxRedemptions,
    ).toBe(5);
    expect(defaultWarnings).toEqual([]);
  });

  it("detaches the products a discount no longer keeps, unless it keeps none", () => {
    const existing = discount({ id: "c1", appliesToProducts: ["p1", "p2", "px"] });
    expect(detachRequest("d", existing, ["p1"], keys)).toEqual({
      type: "detach_discount_products",
      key: "d",
      request: { id: "c1", updateDiscountRequestEntity: { appliesToProducts: ["p1"] } },
      removed: ["k2", "px"],
    });
    expect(detachRequest("d", existing, [], keys)).toBeUndefined();
    expect(detachRequest("d", existing, ["p1", "p2", "px"], keys)).toBeUndefined();
  });
});

describe("what the merchant added in Creem", () => {
  const stored = product({
    id: "p1",
    externalId: "k",
    features: [
      { id: "f1", type: "custom", externalId: null, description: "Mine", privateNote: "n" },
      { id: "f2", type: "custom", externalId: "benefit_1", description: "Old", privateNote: "o" },
      {
        id: "f3",
        type: "licenseKey",
        externalId: null,
        description: "Keys",
        licenseKey: { activationLimit: 1, expiry: null },
      },
    ],
  } as unknown as ProductEntity);

  it("sends back the merchant's features of the migrated types", () => {
    const body: { features?: Feature[] } = {};
    const it_ = item("k");
    setFeatures(
      run(),
      body,
      [{ type: "custom", externalId: "benefit_1", description: "New", privateNote: "x" }],
      stored,
      it_,
    );
    expect(body.features).toEqual([
      { type: "custom", externalId: "benefit_1", description: "New", privateNote: "x" },
      { id: "f1", description: "Mine", type: "custom", privateNote: "n" },
    ]);
    expect(it_.features).toEqual(["benefit_1"]);
    expect(it_.warnings.map((w) => w.code)).toEqual(["feature_kept"]);
  });

  it("never replaces an unkeyed stored feature with an unkeyed migrated one", () => {
    const body: { features?: Feature[] } = {};
    setFeatures(
      run(),
      body,
      [{ type: "custom", description: "New", privateNote: "x" }],
      stored,
      item("k"),
    );
    expect(body.features?.map((f) => f.id ?? "migrated")).toEqual(["migrated", "f1", "f2"]);
  });

  it("leaves the body alone without migrated features", () => {
    const body: { features?: Feature[] } = {};
    setFeatures(run(), body, [], stored, item("k"));
    expect(body).toEqual({});
  });

  it("sends back the merchant's usage prices and resets pay what you want", () => {
    const existing = product({
      id: "p1",
      billingType: "onetime",
      payWhatYouWant: true,
      usagePrices: [
        { meterId: "m_ours", unitPrice: 1, settlementMode: "postpaid" },
        { meterId: "m_theirs", unitPrice: 2, settlementMode: "postpaid" },
      ],
    } as unknown as ProductEntity);
    const body = {
      billingType: "onetime" as const,
      usagePrices: [
        { meterExternalId: "meter_1", unitPrice: 5, settlementMode: "postpaid" as const },
      ],
    };
    const it_ = item("k");
    keepStored(run(), body, existing, it_, new Map([["meter_1", meter({ id: "m_ours" })]]));
    expect(body).toEqual({
      billingType: "onetime",
      usagePrices: [
        { meterExternalId: "meter_1", unitPrice: 5, settlementMode: "postpaid" },
        { meterId: "m_theirs", unitPrice: 2, settlementMode: "postpaid", cap: null },
      ],
      payWhatYouWant: false,
    });
    expect(it_.warnings).toEqual([]);
  });

  it("warns about a stored tax category only when the body names one, and an archived product", () => {
    const existing = product({ id: "p1", taxCategory: "saas", status: "archived" } as never);
    const silent = item("k");
    keepStored(run(), { status: "archived" }, existing, silent);
    expect(silent.warnings).toEqual([]);

    const warned = item("k");
    keepStored(run(), { taxCategory: "ebooks" }, existing, warned);
    expect(warned.warnings).toEqual([
      issue(
        "tax_category_not_updatable",
        "The tax category is saas in Creem and ebooks from Test; the API cannot change it, so change it in the dashboard.",
      ),
      issue("creem_product_archived", "The Creem product is archived; it stays archived."),
    ]);
  });
});

describe("file features", () => {
  const file = (fields: Partial<SourceFile> & { key: string }): SourceFile => ({
    id: fields.key,
    name: `${fields.key}.pdf`,
    productId: "prod",
    unavailable: issue("file_not_available", "No copy."),
    ...fields,
  });
  const digest = (sha256: string) => ({ contentType: "application/pdf", size: 10, sha256 });
  const withFile = (id: string, externalId: string, fileId: string, name: string, sha: string) =>
    product({
      id,
      features: [
        {
          id: `feat_${id}`,
          type: "file",
          externalId,
          description: "Stored description",
          file: { files: [{ id: fileId, fileName: name, sha256: sha }] },
        },
      ],
    } as unknown as ProductEntity);

  it("uploads a new file once per run, and reports it", () => {
    const files = filePlanner(run(), []);
    const warnings: never[] = [];
    const a = files.feature(
      "b1",
      "Downloads",
      [file({ key: "f", digest: digest("s") })],
      undefined,
      "the",
      warnings,
    );
    const b = files.feature(
      "b2",
      "More",
      [file({ key: "f", digest: digest("s") })],
      undefined,
      "the",
      warnings,
    );
    expect(a).toEqual({
      type: "file",
      externalId: "b1",
      description: "Downloads",
      file: { files: [{ id: "upload:f" }] },
    });
    expect(b).toMatchObject({ file: { files: [{ id: "upload:f" }] } });
    expect(files.uploads).toEqual([
      {
        type: "upload_file",
        key: "f",
        sourceFileId: "f",
        request: {
          purpose: "product_file",
          filename: "f.pdf",
          contentType: "application/pdf",
          size: 10,
          sha256: "s",
        },
      },
    ]);
    expect(files.items.get("f")).toMatchObject({ action: "create", status: "pending" });
  });

  it("keeps the stored copy, reuses another product's, and keeps files the source dropped", () => {
    const stored = withFile("p1", "b1", "file_stored", "a.pdf", "sha_a");
    const other = withFile("p2", "b9", "file_other", "b.pdf", "sha_b");
    const files = filePlanner(run(), [stored, other]);
    const warnings: ReturnType<typeof issue>[] = [];
    const feature = files.feature(
      "b1",
      "Downloads",
      [file({ key: "b", name: "b.pdf", sha256: "sha_b" })],
      stored,
      "the source's",
      warnings,
    );
    expect(feature).toEqual({
      type: "file",
      externalId: "b1",
      description: "Stored description",
      file: { files: [{ id: "file_other" }, { id: "file_stored" }] },
    });
    expect(files.uploads).toEqual([]);
    expect(files.items.get("b")).toMatchObject({ action: "unchanged", creem_id: "file_other" });
    expect(warnings.map((w) => w.message)).toEqual([
      "Creem file file_stored (a.pdf) isn't one of the source's files; it stays in the feature. Remove it in Creem if buyers shouldn't get it.",
    ]);
  });

  it("finds a stored copy by the digest's SHA-256 when the source names none", () => {
    const stored = withFile("p1", "b1", "file_stored", "a.pdf", "sha_a");
    const files = filePlanner(run(), [stored]);
    const warnings: ReturnType<typeof issue>[] = [];
    const feature = files.feature(
      "b1",
      "D",
      [file({ key: "a", name: "a.pdf", digest: digest("sha_a") })],
      stored,
      "the",
      warnings,
    );
    expect(feature).toMatchObject({ file: { files: [{ id: "file_stored" }] } });
    expect(files.uploads).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("gives a file it can't migrate a reason, and no feature without files", () => {
    const files = filePlanner(run(), []);
    const skip = issue("file_not_found", "Gone.");
    expect(
      files.feature("b1", "D", [file({ key: "x", skip }), file({ key: "y" })], undefined, "", []),
    ).toBeUndefined();
    expect(files.items.get("x")?.reason).toEqual(skip);
    expect(files.items.get("y")?.reason).toEqual(issue("file_not_available", "No copy."));
  });
});

describe("meters", () => {
  const body = {
    externalId: "m",
    name: "Calls",
    eventName: "api_call",
    aggregation: "count" as const,
    filter: { conjunction: "and" as const, clauses: [] },
    unitLabel: "calls",
  };

  it("creates a meter without an empty filter", () => {
    expect(meterWrite(run(), body, undefined, [])).toEqual({
      body: {
        externalId: "m",
        name: "Calls",
        eventName: "api_call",
        aggregation: "count",
        unitLabel: "calls",
      },
      unitLabel: "calls",
    });
  });

  it("sends a stored meter its filter and keeps its unit label", () => {
    const warnings: ReturnType<typeof issue>[] = [];
    const stored = meter({ id: "cm", externalId: "m", unitLabel: "requests" });
    expect(meterWrite(run(), body, stored, warnings)).toEqual({
      body: {
        externalId: "m",
        name: "Calls",
        eventName: "api_call",
        aggregation: "count",
        filter: { conjunction: "and", clauses: [] },
      },
      unitLabel: "requests",
    });
    expect(warnings.map((w) => w.code)).toEqual(["unit_label_not_writable"]);
  });

  it("fails a stored meter whose event name changed", () => {
    const stored = meter({ id: "cm", externalId: "m", eventName: "old_event" });
    const result = meterWrite(run(), body, stored, []);
    expect(result).toMatchObject({ fail: { code: "meter_event_name_changed", status: null } });
  });

  it("plans one item per meter, and the labels and failures by source id", () => {
    const stored = meter({ id: "cm2", externalId: "key_2", eventName: "other" });
    const planned = planMeters(
      ["1", "2", "3"],
      byKey([stored]),
      (id) => ({ key: `key_${id}`, id, name: `Meter ${id}` }),
      (id, existing, warnings) =>
        id === "3"
          ? { skip: issue("archived", "Archived.") }
          : meterWrite(run(), { ...body, externalId: `key_${id}` }, existing, warnings),
    );
    expect(planned.items.map((i) => [i.key, i.action, i.status, i.creem_id])).toEqual([
      ["key_1", "create", "pending", null],
      ["key_2", "update", "failed", "cm2"],
      ["key_3", "skip", null, null],
    ]);
    expect(planned.requests.map((r) => r.key)).toEqual(["key_1"]);
    expect([...planned.unitLabels]).toEqual([["1", "calls"]]);
    expect([...planned.failed]).toEqual(["2"]);
  });
});

describe("adoption", () => {
  it("skips an item whose proposal waits, naming the one candidate", () => {
    const adoption = adoptionMatcher({});
    const candidate = product({ id: "p1", name: "Pro" });
    const it_ = item("k");
    const found = adoption.resolve(
      "product",
      "k",
      new Map(),
      [candidate],
      [candidate],
      () => [],
      it_,
    );
    expect(found).toBeUndefined();
    expect(it_.creem_id).toBe("p1");
    expect(it_.reason?.code).toBe("adoption_unconfirmed");
  });

  it("uses the given reason for a waiting proposal, and returns the adopted object", () => {
    const candidate = product({ id: "p1", name: "Pro" });
    const custom = issue("adoption_unconfirmed", "Move the key.");
    const waiting = item("k");
    adoptionMatcher({}).resolve(
      "product",
      "k",
      new Map(),
      [candidate],
      [candidate],
      () => [],
      waiting,
      custom,
    );
    expect(waiting.reason).toBe(custom);

    const adopted = item("k");
    const found = adoptionMatcher({ "adopt:k": "p1" }).resolve(
      "product",
      "k",
      new Map(),
      [candidate],
      [candidate],
      () => [],
      adopted,
    );
    expect(found).toEqual({ existing: candidate });
    expect(adopted.adopted_from).toBe("p1");
  });

  it("names no candidate when several wait, and puts a rejected answer before the given reason", () => {
    const a = product({ id: "p1", name: "Pro" });
    const b = product({ id: "p2", name: "Pro" });
    const several = item("k");
    adoptionMatcher({}).resolve("product", "k", new Map(), [a, b], [a, b], () => [], several);
    expect(several.creem_id).toBeNull();
    expect(several.reason?.code).toBe("adoption_unconfirmed");

    const matcher = adoptionMatcher({ "adopt:k": "p9" });
    const rejected = item("k", "product", { creem_id: "p1" });
    const custom = issue("adoption_unconfirmed", "Move the key.");
    const found = matcher.resolve("product", "k", new Map(), [a], [a], () => [], rejected, custom);
    expect(found).toBeUndefined();
    expect(rejected.creem_id).toBeNull();
    expect(rejected.reason?.code).toBe("adoption_answer_invalid");
    expect(matcher.answerErrors.map((e) => e.code)).toEqual(["adoption_answer_invalid"]);
  });

  it("creates a new object when the answer is `new`", () => {
    const candidate = product({ id: "p1", name: "Pro" });
    const matcher = adoptionMatcher({ "adopt:k": "new" });
    const it_ = item("k");
    expect(
      matcher.resolve("product", "k", new Map(), [candidate], [candidate], () => [], it_),
    ).toEqual({ existing: undefined });
    expect(it_.reason).toBeNull();
    expect(matcher.proposals.map((p) => p.decision)).toEqual(["declined"]);
  });
});

describe("the plan", () => {
  it("assembles the report, rejects unused answers, and maps stored groups", () => {
    const adoption = adoptionMatcher({ "adopt:typo": "new" });
    const items = [item("k", "product", { action: "create", status: "pending" })];
    const group = {
      id: "g1",
      externalId: "grp",
      products: [{ id: "p1" }],
    } as unknown as ProductGroupEntity;
    const plan = finishPlan(
      catalog({ productGroups: [group] }),
      {
        source: { provider: "test", store_id: "s", store_name: "S", currency: "USD" },
        items,
        notMigrated: outOfScope([["customers", "Not read."]]),
        requests: [],
        matchers: [adoption],
      },
      { guardPeriods: false },
    );
    expect(plan.report).toMatchObject({
      schema: "creem.migration_report",
      mode: "plan",
      summary: expect.objectContaining({ create: 1 }),
      items,
      proposals: [],
      not_migrated: [{ kind: "customers", reason: issue("out_of_scope", "Not read.") }],
      fetch_failures: [],
    });
    expect(plan.answerErrors.map((e) => e.code)).toEqual(["adoption_answer_invalid"]);
    expect(plan.productGroupOf).toEqual({ p1: { id: "g1", externalId: "grp" } });
  });

  it("guards period changes by default", () => {
    const stored = product({ id: "p1", externalId: "k", billingPeriod: "every-month" });
    const other = product({ id: "p2", externalId: "k2" });
    const held = discount({ id: "c1", duration: "repeating", appliesToProducts: ["p1", "p2"] });
    const write = plannedProductWrite(
      run(),
      "k",
      { externalId: "k", billingType: "recurring", billingPeriod: "every-year" },
      stored,
      item("k"),
    );
    const plan = finishPlan(catalog({ products: [stored, other], discounts: [held] }), {
      source: { provider: "test", store_id: "s", store_name: "S", currency: null },
      items: [item("k", "product", { action: "update", status: "pending" })],
      notMigrated: [],
      requests: [write],
      matchers: [],
    });
    expect(plan.requests.map((r) => r.type)).toEqual([
      "detach_discount_products",
      "upsert_product",
    ]);

    const unguarded = finishPlan(
      catalog({ products: [stored, other], discounts: [held] }),
      {
        source: { provider: "test", store_id: "s", store_name: "S", currency: null },
        items: [item("k", "product", { action: "update", status: "pending" })],
        notMigrated: [],
        requests: [write],
        matchers: [],
      },
      { guardPeriods: false },
    );
    expect(unguarded.requests).toEqual([write]);
  });

  it("lists every matcher's proposals and rejected answers, in order", () => {
    const candidate = product({ id: "p1", name: "Pro" });
    const first = adoptionMatcher({ "adopt:typo": "new" });
    const second = adoptionMatcher({ "adopt:other": "new" });
    second.resolve("product", "k", new Map(), [candidate], [candidate], () => [], item("k"));
    const plan = finishPlan(
      catalog(),
      {
        source: { provider: "test", store_id: "s", store_name: "S", currency: null },
        items: [],
        notMigrated: [],
        requests: [],
        matchers: [first, second],
      },
      { guardPeriods: false },
    );
    expect(plan.report.proposals.map((p) => p.key)).toEqual(["k"]);
    expect(plan.answerErrors.map((e) => e.message.split(":")[0])).toEqual([
      "--adopt typo=new",
      "--adopt other=new",
    ]);
  });
});

describe("a source's own words", () => {
  it("names Creem in a meter's failure, and words the kept unit label itself", () => {
    const named = planRun("Shop", { creem: "CREEM" });
    const body = {
      externalId: "m",
      name: "Calls",
      eventName: "api_call",
      aggregation: "count" as const,
      filter: { conjunction: "and" as const, clauses: [] },
      unitLabel: "calls",
    };
    const renamed = meterWrite(named, body, meter({ id: "cm", eventName: "old_event" }), []);
    expect(renamed).toMatchObject({
      fail: {
        message:
          'The Shop meter counts the event "api_call"; the CREEM meter counts "old_event", and a meter\'s event name can\'t change. Neither the meter nor the products priced on it are written.',
        hint: 'Send the events to CREEM as "old_event", or create a CREEM meter for "api_call" and move the usage prices to it by hand.',
      },
    });

    const warnings: ReturnType<typeof issue>[] = [];
    meterWrite(named, body, meter({ id: "cm", unitLabel: "requests" }), warnings, {
      unitLabelKept: (planned, stored) => `Unit ${planned}, kept ${stored}.`,
    });
    expect(warnings).toEqual([issue("unit_label_not_writable", "Unit calls, kept requests.")]);
  });

  it("sends back an unkeyed stored feature without a warning with `reportKept` off", () => {
    const stored = product({
      id: "p1",
      features: [{ id: "f1", type: "custom", description: "Mine", privateNote: "n" }],
    } as Partial<ProductEntity> & { id: string });
    const body: { features?: Feature[] } = {};
    const kept = item("k");
    setFeatures(
      run(),
      body,
      [{ type: "custom", externalId: "b1", description: "New", privateNote: "x" }],
      stored,
      kept,
      { reportKept: false },
    );
    expect(body.features?.map((f) => f.description)).toEqual(["New", "Mine"]);
    expect(kept.warnings).toEqual([]);
  });
});

describe("the run", () => {
  it("spells the source and Creem in messages as its migrator names them", () => {
    const named = planRun("Shop", { creem: "CREEM" });
    const taken = item("d", "discount");
    discountCreate(
      named,
      "d",
      { name: "S" },
      "SAVE",
      [discount({ id: "c1", code: "save" })],
      taken,
    );
    expect(taken.reason?.message).toBe("CREEM discount c1 already uses the code SAVE.");

    const warned = item("k");
    keepStored(
      named,
      { taxCategory: "ebooks" },
      product({ id: "p1", taxCategory: "saas" }),
      warned,
    );
    expect(warned.warnings.map((w) => w.message)).toEqual([
      "The tax category is saas in CREEM and ebooks from Shop; the API cannot change it, so change it in the dashboard.",
    ]);
  });

  it("keeps a stored trial for a source that maps none", () => {
    const stored = product({ id: "p1", externalId: "k", trialPeriodDays: 7 });
    const body = { externalId: "k", name: "A", billingType: "recurring" as const };
    expect(plannedProductWrite(run(), "k", body, stored, item("k"), { keepTrial: true })).toEqual({
      type: "upsert_product",
      key: "k",
      request: { createProductRequestEntity: body },
    });
  });
});
