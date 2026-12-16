import { describe, expect, it } from "vitest";
import type { DiscountEntity, ProductEntity } from "creem/models/components";
import type { MigrationRequest } from "../src/lib/migration/plan";
import { FULL_DISCOUNT_CYCLES } from "../src/lib/migration/billing";
import { billingPeriodKey, guardPeriodChanges } from "../src/lib/migration/period-guard";
import { executeMigration } from "../src/lib/migration/writer";
import {
  MIGRATION_REPORT_SCHEMA,
  MIGRATION_REPORT_VERSION,
  newItem,
  summarize,
  type MigrationItem,
  type MigrationReport,
} from "../src/lib/migration/report";

const monthly = { billingType: "recurring", billingPeriod: "every-month" } as const;
const yearly = { billingType: "recurring", billingPeriod: "every-year" } as const;

const product = (id: string, key: string | null, billing: object = monthly) =>
  ({ id, externalId: key, name: id, ...billing }) as unknown as ProductEntity;
const discount = (
  id: string,
  key: string | null,
  products: string[],
  duration = "repeating",
): DiscountEntity =>
  ({
    id,
    externalId: key,
    code: id.toUpperCase(),
    name: id,
    duration,
    durationInMonths: duration === "repeating" ? 12 : undefined,
    appliesToProducts: products,
  }) as unknown as DiscountEntity;

const productItem = (key: string, fields: Partial<MigrationItem> = {}) =>
  newItem({
    kind: "product",
    key,
    name: key,
    source: { type: "product", id: key },
    action: "update",
    status: "pending",
    ...fields,
  });
const discountItem = (key: string, fields: Partial<MigrationItem> = {}) =>
  newItem({
    kind: "discount",
    key,
    name: key,
    source: { type: "discount", id: key },
    action: "update",
    status: "pending",
    ...fields,
  });
const report = (items: MigrationItem[]): MigrationReport => ({
  schema: MIGRATION_REPORT_SCHEMA,
  version: MIGRATION_REPORT_VERSION,
  source: { provider: "test", store_id: "s", store_name: "S", currency: null },
  mode: "plan",
  summary: summarize(items),
  items,
  proposals: [],
  not_migrated: [],
  fetch_failures: [],
});
const upsert = (key: string, billing: object = yearly): MigrationRequest => ({
  type: "upsert_product",
  key,
  request: {
    createProductRequestEntity: {
      externalId: key,
      name: key,
      price: 1000,
      currency: "USD",
      ...billing,
    } as never,
  },
});
const removals = (requests: MigrationRequest[]) =>
  requests.filter((r) => r.type === "detach_discount_products");

describe("billingPeriodKey", () => {
  it("compares presets, custom periods and one-time products", () => {
    expect(billingPeriodKey(yearly)).toBe(
      billingPeriodKey({
        billingType: "recurring",
        billingPeriod: "custom",
        recurringInterval: "month",
        recurringIntervalCount: 12,
      }),
    );
    expect(billingPeriodKey(monthly)).not.toBe(billingPeriodKey(yearly));
    expect(
      billingPeriodKey({
        billingType: "recurring",
        billingPeriod: "custom",
        recurringInterval: "week",
        recurringIntervalCount: 8,
      }),
    ).toBe("week:8");
    expect(billingPeriodKey({ billingType: "onetime", billingPeriod: "once" })).toBe("onetime");
    expect(billingPeriodKey({})).toBeUndefined();
  });
});

describe("guardPeriodChanges", () => {
  const catalog = (
    discounts: DiscountEntity[],
    products = [product("prod_a", "a"), product("prod_y", "y")],
  ) => ({
    products,
    discounts,
  });

  it("takes a product whose period changes off a stored repeating discount first, and its write waits", () => {
    const plan = { requests: [upsert("y")], report: report([productItem("y")]) };
    const guarded = guardPeriodChanges(
      plan,
      catalog([discount("disc_1", "d1", ["prod_a", "prod_y"])]),
    );
    expect(guarded.requests[0]).toEqual({
      type: "detach_discount_products",
      key: "d1",
      request: { id: "disc_1", updateDiscountRequestEntity: { appliesToProducts: ["prod_a"] } },
      removed: ["y"],
    });
    expect(guarded.requests[1]).toMatchObject({
      type: "upsert_product",
      key: "y",
      dependsOn: ["d1"],
    });
    // Pure: the input plan is unchanged.
    expect(plan.requests).toHaveLength(1);
    expect(plan.requests[0]).not.toHaveProperty("dependsOn");
    expect(plan.report.items).toHaveLength(1);
  });

  it("leaves the plan alone without a period change, a stored product, or a repeating discount", () => {
    const unchanged = { requests: [upsert("y", monthly)], report: report([productItem("y")]) };
    expect(
      guardPeriodChanges(unchanged, catalog([discount("disc_1", "d1", ["prod_a", "prod_y"])])),
    ).toEqual(unchanged);
    const created = {
      requests: [upsert("new")],
      report: report([productItem("new", { action: "create" })]),
    };
    expect(
      guardPeriodChanges(created, catalog([discount("disc_1", "d1", ["prod_a", "prod_y"])])),
    ).toEqual(created);
    const once = { requests: [upsert("y")], report: report([productItem("y")]) };
    expect(
      guardPeriodChanges(once, catalog([discount("disc_1", "d1", ["prod_a", "prod_y"], "once")])),
    ).toEqual(once);
  });

  it("merges into the plan's own removal for the discount", () => {
    const own: MigrationRequest = {
      type: "detach_discount_products",
      key: "d1",
      request: {
        id: "disc_1",
        updateDiscountRequestEntity: { appliesToProducts: ["prod_a", "prod_y"] },
      },
      removed: ["b"],
    };
    const plan = {
      requests: [own, upsert("y")],
      report: report([productItem("y"), discountItem("d1")]),
    };
    const products = [product("prod_a", "a"), product("prod_b", "b"), product("prod_y", "y")];
    const guarded = guardPeriodChanges(
      plan,
      catalog([discount("disc_1", "d1", ["prod_a", "prod_b", "prod_y"])], products),
    );
    expect(removals(guarded.requests)).toEqual([
      {
        ...own,
        request: { id: "disc_1", updateDiscountRequestEntity: { appliesToProducts: ["prod_a"] } },
        removed: ["b", "y"],
      },
    ]);
    expect(guarded.requests.find((r) => r.key === "y")).toMatchObject({ dependsOn: ["d1"] });
    expect(guarded.report.items.find((i) => i.key === "d1")!.warnings).toEqual([]);
  });

  it("keeps the plan's own removal and holds the product it would leave alone on the discount", () => {
    const own: MigrationRequest = {
      type: "detach_discount_products",
      key: "d1",
      request: { id: "disc_1", updateDiscountRequestEntity: { appliesToProducts: ["prod_y"] } },
      removed: ["a"],
    };
    const plan = {
      requests: [own, upsert("y")],
      report: report([productItem("y"), discountItem("d1")]),
    };
    const guarded = guardPeriodChanges(
      plan,
      catalog([discount("disc_1", "d1", ["prod_a", "prod_y"])]),
    );
    // No fallback that puts `a` back: the plan's own removal stays as it is.
    expect(removals(guarded.requests)).toEqual([own]);
    expect(guarded.requests.find((r) => r.key === "y")).toBeUndefined();
    expect(guarded.report.items.find((i) => i.key === "y")).toMatchObject({
      status: "failed",
      error: { code: "discount_last_product" },
    });
  });

  it("decides the last product after the plan's own removal: a product it takes off is never held (G1)", () => {
    const own: MigrationRequest = {
      type: "detach_discount_products",
      key: "d1",
      request: { id: "disc_1", updateDiscountRequestEntity: { appliesToProducts: ["prod_a"] } },
      removed: ["n"],
    };
    const products = [product("prod_a", "a"), product("prod_n", "n")];
    const plan = {
      requests: [own, upsert("a"), upsert("n")],
      report: report([productItem("a"), productItem("n"), discountItem("d1")]),
    };
    const guarded = guardPeriodChanges(
      plan,
      catalog([discount("disc_1", "d1", ["prod_a", "prod_n"])], products),
    );
    expect(removals(guarded.requests)).toEqual([own]);
    expect(guarded.requests.find((r) => r.key === "a")).toBeUndefined();
    expect(guarded.report.items.find((i) => i.key === "a")!.error?.code).toBe(
      "discount_last_product",
    );
    expect(guarded.requests.find((r) => r.key === "n")).toMatchObject({ dependsOn: ["d1"] });
    expect(guarded.report.items.find((i) => i.key === "n")!.status).toBe("pending");
  });

  it("holds the product the plan's own removal leaves alone, and keeps the removal (G2)", () => {
    const own: MigrationRequest = {
      type: "detach_discount_products",
      key: "d1",
      request: { id: "disc_1", updateDiscountRequestEntity: { appliesToProducts: ["prod_a"] } },
      removed: ["n"],
    };
    const products = [product("prod_a", "a"), product("prod_n", "n")];
    const plan = {
      requests: [own, upsert("a"), upsert("n", monthly)],
      report: report([productItem("a"), productItem("n"), discountItem("d1")]),
    };
    const guarded = guardPeriodChanges(
      plan,
      catalog([discount("disc_1", "d1", ["prod_a", "prod_n"])], products),
    );
    expect(removals(guarded.requests)).toEqual([own]);
    expect(guarded.report.items.find((i) => i.key === "a")!.error?.code).toBe(
      "discount_last_product",
    );
    expect(guarded.requests.find((r) => r.key === "n")).not.toHaveProperty("dependsOn");
  });

  it("doesn't hold a product only because another one is held on the same discount", () => {
    const products = [product("prod_a", "a"), product("prod_b", "b")];
    const plan = {
      requests: [upsert("a"), upsert("b")],
      report: report([productItem("a"), productItem("b"), discountItem("d2"), discountItem("d1")]),
    };
    const guarded = guardPeriodChanges(
      plan,
      catalog(
        [discount("disc_2", "d2", ["prod_a", "prod_b"]), discount("disc_1", "d1", ["prod_a"])],
        products,
      ),
    );
    // `a` is the last product on d1, so it stays on d2 too, and `b` leaves d2.
    expect(guarded.report.items.find((i) => i.key === "a")!.error?.code).toBe(
      "discount_last_product",
    );
    expect(removals(guarded.requests)).toEqual([
      expect.objectContaining({
        key: "d2",
        request: { id: "disc_2", updateDiscountRequestEntity: { appliesToProducts: ["prod_a"] } },
        removed: ["b"],
      }),
    ]);
    expect(guarded.requests.find((r) => r.key === "b")).toMatchObject({ dependsOn: ["d2"] });
  });

  it("treats a partial update as the stored period with the written fields over it", () => {
    const update = (fields: object): MigrationRequest => ({
      type: "update_product",
      key: "y",
      request: { id: "prod_y", updateProductRequestEntity: fields as never },
    });
    const discounts = [discount("disc_1", "d1", ["prod_a", "prod_y"])];
    const yearlyOnly = {
      requests: [update({ billingPeriod: "every-year" })],
      report: report([productItem("y")]),
    };
    const guarded = guardPeriodChanges(yearlyOnly, catalog(discounts));
    expect(removals(guarded.requests)).toEqual([
      expect.objectContaining({ key: "d1", removed: ["y"] }),
    ]);
    expect(guarded.requests.find((r) => r.type === "update_product")).toMatchObject({
      dependsOn: ["d1"],
    });
    const countOnly = {
      requests: [update({ recurringIntervalCount: 3 })],
      report: report([productItem("y")]),
    };
    const custom = product("prod_y", "y", {
      billingType: "recurring",
      billingPeriod: "custom",
      recurringInterval: "month",
      recurringIntervalCount: 1,
    });
    expect(
      removals(
        guardPeriodChanges(countOnly, catalog(discounts, [product("prod_a", "a"), custom]))
          .requests,
      ),
    ).toHaveLength(1);
    const nameOnly = { requests: [update({ name: "Y" })], report: report([productItem("y")]) };
    expect(guardPeriodChanges(nameOnly, catalog(discounts))).toEqual(nameOnly);
  });

  it("keeps a failed item of the discount failed, and still takes the product off", () => {
    const failed = discountItem("d1", {
      action: "skip",
      status: "failed",
      error: { code: "key_collision", message: "Two source objects share the key.", status: null },
    });
    const plan = { requests: [upsert("y")], report: report([productItem("y"), failed]) };
    const guarded = guardPeriodChanges(
      plan,
      catalog([discount("disc_1", "d1", ["prod_a", "prod_y"])]),
    );
    expect(guarded.report.items.find((i) => i.key === "d1")).toMatchObject({
      action: "skip",
      status: "failed",
      error: { code: "key_collision" },
    });
    expect(removals(guarded.requests)).toEqual([
      expect.objectContaining({ key: "d1", request: expect.objectContaining({ id: "disc_1" }) }),
    ]);
  });

  it("never matches an unkeyed discount by its id as a key: each discount gets its own removal", () => {
    const products = [product("prod_a", "a"), product("prod_y", "y")];
    const plan = {
      requests: [upsert("y")],
      report: report([productItem("y"), discountItem("disc_25", { creem_id: "disc_99" })]),
    };
    const guarded = guardPeriodChanges(
      plan,
      catalog(
        [
          // Unkeyed, whose id is the other discount's key.
          discount("disc_25", null, ["prod_a", "prod_y"]),
          discount("disc_99", "disc_25", ["prod_a", "prod_y"]),
        ],
        products,
      ),
    );
    const planned = removals(guarded.requests);
    expect(planned.map((r) => r.request.id)).toEqual(["disc_25", "disc_99"]);
    const keys = planned.map((r) => r.key);
    expect(new Set(keys).size).toBe(2);
    expect(keys).toContain("disc_25");
    expect(guarded.requests.find((r) => r.key === "y")).toMatchObject({
      dependsOn: expect.arrayContaining(keys),
    });
    const discountKeys = guarded.report.items
      .filter((i) => i.kind === "discount")
      .map((i) => i.key);
    expect(new Set(discountKeys).size).toBe(discountKeys.length);
    expect(guarded.report.items.find((i) => i.key === "disc_25")!.creem_id).toBe("disc_99");
  });

  it("matches a discount's item by Creem id: an unanswered adoption gets no second item", () => {
    const plan = {
      requests: [upsert("y")],
      report: report([
        productItem("y"),
        discountItem("polar_d", {
          action: "skip",
          status: null,
          creem_id: "disc_1",
          reason: { code: "adoption_unconfirmed", message: "Answer the proposal." },
        }),
      ]),
    };
    const guarded = guardPeriodChanges(
      plan,
      catalog([discount("disc_1", null, ["prod_a", "prod_y"])]),
    );
    expect(guarded.report.items.filter((i) => i.kind === "discount")).toHaveLength(1);
    expect(removals(guarded.requests)).toEqual([
      expect.objectContaining({
        key: "polar_d",
        request: expect.objectContaining({ id: "disc_1" }),
      }),
    ]);
  });

  it("gives the merchant's discount its own item when a skipped source discount only names it", () => {
    const plan = {
      requests: [upsert("y")],
      report: report([
        productItem("y"),
        // Skipped because the merchant's unkeyed discount already holds the code.
        discountItem("polar_x", {
          action: "skip",
          status: null,
          creem_id: "disc_t",
          reason: { code: "code_taken", message: "Creem discount disc_t has the code SAVE." },
        }),
      ]),
    };
    const guarded = guardPeriodChanges(
      plan,
      catalog([discount("disc_t", null, ["prod_a", "prod_y"])]),
    );
    const source = guarded.report.items.find((i) => i.key === "polar_x")!;
    expect(source).toMatchObject({ action: "skip", reason: { code: "code_taken" } });
    const own = guarded.report.items.find(
      (i) => i.kind === "discount" && i.source.type === "creem_discount",
    );
    expect(own).toMatchObject({ key: "disc_t", source: { id: "disc_t" } });
    expect(removals(guarded.requests)).toEqual([
      expect.objectContaining({
        key: "disc_t",
        request: expect.objectContaining({ id: "disc_t" }),
      }),
    ]);
  });

  it("takes the product off every stored repeating discount that lists it", () => {
    const products = [product("prod_a", "a"), product("prod_b", "b"), product("prod_y", "y")];
    const plan = {
      requests: [upsert("y")],
      report: report([productItem("y"), discountItem("d1"), discountItem("d2")]),
    };
    const guarded = guardPeriodChanges(
      plan,
      catalog(
        [
          discount("disc_1", "d1", ["prod_a", "prod_y"]),
          discount("disc_2", "d2", ["prod_y", "prod_b"]),
        ],
        products,
      ),
    );
    expect(removals(guarded.requests).map((r) => [r.key, r.request])).toEqual([
      ["d1", { id: "disc_1", updateDiscountRequestEntity: { appliesToProducts: ["prod_a"] } }],
      ["d2", { id: "disc_2", updateDiscountRequestEntity: { appliesToProducts: ["prod_b"] } }],
    ]);
    expect(guarded.requests.find((r) => r.key === "y")).toMatchObject({ dependsOn: ["d1", "d2"] });
  });

  it("resolves an adoption's PATCH to the stored product it adopts", () => {
    const products = [product("prod_a", "a"), product("prod_u", null)];
    const adopt: MigrationRequest = {
      type: "adopt_product",
      key: "y",
      request: {
        id: "prod_u",
        updateProductRequestEntity: { externalId: "y", ...yearly } as never,
      },
    };
    const plan = {
      requests: [adopt],
      report: report([productItem("y", { adopted_from: "prod_u" }), discountItem("d1")]),
    };
    const guarded = guardPeriodChanges(
      plan,
      catalog([discount("disc_1", "d1", ["prod_a", "prod_u"])], products),
    );
    expect(removals(guarded.requests)).toEqual([
      expect.objectContaining({
        key: "d1",
        request: { id: "disc_1", updateDiscountRequestEntity: { appliesToProducts: ["prod_a"] } },
        removed: ["y"],
      }),
    ]);
    expect(guarded.requests.find((r) => r.type === "adopt_product")).toMatchObject({
      dependsOn: ["d1"],
    });
  });

  it("holds the write of a discount's last product, and plans no empty removal", () => {
    const plan = {
      requests: [upsert("y")],
      report: report([productItem("y"), discountItem("d1")]),
    };
    const guarded = guardPeriodChanges(plan, catalog([discount("disc_1", "d1", ["prod_y"])]));
    expect(guarded.requests).toEqual([]);
    expect(guarded.report.items[0]).toMatchObject({
      status: "failed",
      error: { code: "discount_last_product", hint: expect.stringContaining("DISC_1 (disc_1)") },
    });
    expect(guarded.report.summary.failed).toBe(1);
  });

  it("gives a discount the plan doesn't have an item, and makes a skipped one an update", () => {
    const plan = {
      requests: [upsert("y")],
      report: report([
        productItem("y"),
        discountItem("d2", {
          action: "skip",
          status: null,
          reason: { code: "discount_used_up", message: "Used up." },
        }),
      ]),
    };
    const guarded = guardPeriodChanges(
      plan,
      catalog([
        discount("disc_1", null, ["prod_a", "prod_y"]),
        discount("disc_2", "d2", ["prod_a", "prod_y"]),
      ]),
    );
    const [synthetic, keyed] = removals(guarded.requests);
    expect(keyed.key).toBe("d2");
    expect(synthetic.request.id).toBe("disc_1");
    const added = guarded.report.items.find((i) => i.key === synthetic.key)!;
    expect(added).toMatchObject({
      kind: "discount",
      source: { type: "creem_discount", id: "disc_1" },
      action: "update",
      status: "pending",
      creem_id: "disc_1",
      changes: ["applies_to_products"],
      warnings: [expect.objectContaining({ code: "discount_products_removed" })],
    });
    expect(guarded.report.items.find((i) => i.key === "d2")).toMatchObject({
      action: "update",
      status: "pending",
      reason: null,
      warnings: [
        { code: "discount_used_up", message: "Used up." },
        expect.objectContaining({ code: "discount_products_removed" }),
      ],
    });
  });
  it("leaves a stored repeating discount of Creem's maximum length alone: it stands for forever", () => {
    const forever = (products: string[]) => ({
      ...discount("disc_1", "d1", products),
      type: "percentage",
      percentage: 100,
      durationInMonths: FULL_DISCOUNT_CYCLES,
    });
    const only = { requests: [upsert("y")], report: report([productItem("y")]) };
    expect(guardPeriodChanges(only, catalog([forever(["prod_y"])]))).toEqual(only);
    const shared = { requests: [upsert("y")], report: report([productItem("y")]) };
    expect(guardPeriodChanges(shared, catalog([forever(["prod_a", "prod_y"])]))).toEqual(shared);
    // One cycle less is a count, which a period change would stretch.
    const counted = guardPeriodChanges(
      { requests: [upsert("y")], report: report([productItem("y")]) },
      catalog([{ ...forever(["prod_y"]), durationInMonths: FULL_DISCOUNT_CYCLES - 1 }]),
    );
    expect(counted.report.items[0].error?.code).toBe("discount_last_product");
    // 1200 daily cycles are about 3 years; billed monthly they'd be 100: a count.
    const daily = {
      billingType: "recurring",
      billingPeriod: "custom",
      recurringInterval: "day",
      recurringIntervalCount: 1,
    };
    const stretched = guardPeriodChanges(
      { requests: [upsert("y", monthly)], report: report([productItem("y")]) },
      catalog([forever(["prod_y"])], [product("prod_y", "y", daily)]),
    );
    expect(stretched.report.items[0].error?.code).toBe("discount_last_product");
    // Only 100% off stands for forever: a 10% discount of 1200 cycles is a count.
    const partial = guardPeriodChanges(
      { requests: [upsert("y")], report: report([productItem("y")]) },
      catalog([{ ...forever(["prod_y"]), percentage: 10 }]),
    );
    expect(partial.report.items[0].error?.code).toBe("discount_last_product");
  });

  it("says how to get out when the plan's own update moves the discount off its last product", () => {
    const products = [product("prod_a", "a"), product("prod_y", "y")];
    const moves: MigrationRequest[] = [
      {
        type: "update_discount",
        key: "d1",
        request: {
          id: "disc_1",
          updateDiscountRequestEntity: {
            appliesToProducts: [],
            appliesToProductExternalIds: ["a"],
          },
        },
        dependsOn: ["y", "a"],
      },
      {
        type: "upsert_discount",
        key: "d1",
        request: {
          createDiscountRequestEntity: {
            externalId: "d1",
            appliesToProducts: ["prod_a"],
          } as never,
        },
        dependsOn: ["y"],
      },
    ];
    for (const move of moves) {
      const plan = {
        requests: [upsert("y"), move],
        report: report([productItem("y"), discountItem("d1")]),
      };
      const guarded = guardPeriodChanges(
        plan,
        catalog([discount("disc_1", "d1", ["prod_y"])], products),
      );
      expect(guarded.requests.find((r) => r.key === "y")).toBeUndefined();
      const error = guarded.report.items.find((i) => i.key === "y")!.error!;
      expect(error.code).toBe("discount_last_product");
      expect(error.hint).toMatch(/once with `--force`.*DISC_1 \(disc_1\).*then run it again/i);
      // The held product no longer blocks the discount that leaves it.
      expect(guarded.requests.find((r) => r.key === "d1")!).toMatchObject({
        dependsOn: move.dependsOn!.filter((k) => k !== "y"),
      });
    }
  });

  it("keeps the plain hint when the plan's own update keeps the held product, or names none", () => {
    const products = [product("prod_a", "a"), product("prod_y", "y")];
    const update = (body: object): MigrationRequest => ({
      type: "update_discount",
      key: "d1",
      request: { id: "disc_1", updateDiscountRequestEntity: body as never },
      dependsOn: ["y"],
    });
    for (const body of [
      { appliesToProducts: ["prod_y"], appliesToProductExternalIds: ["a"] },
      { appliesToProductExternalIds: ["a", "y"] },
      { appliesToProducts: [] },
      { name: "D1" },
    ]) {
      const guarded = guardPeriodChanges(
        {
          requests: [upsert("y"), update(body)],
          report: report([productItem("y"), discountItem("d1")]),
        },
        catalog([discount("disc_1", "d1", ["prod_y"])], products),
      );
      const error = guarded.report.items.find((i) => i.key === "y")!.error!;
      expect(error.hint).not.toContain("--force");
      expect(guarded.requests.find((r) => r.key === "d1")).toMatchObject({ dependsOn: ["y"] });
    }
  });
});

describe("a run stopped by the plan's own holds", () => {
  const stopped = (items: MigrationItem[]) =>
    executeMigration(
      {} as never,
      { requests: [], report: report(items), answerErrors: [], productGroupOf: {} },
      { files: {} },
    );
  const held = (key: string, code: string) =>
    productItem(key, { status: "failed", error: { code, message: "Held.", status: null } });

  it("says the migrator held the items, not that Creem's check refused them", async () => {
    await expect(
      stopped([held("y", "discount_last_product"), held("z", "dependency_failed")]),
    ).rejects.toThrow(/^The migrator held 2 item\(s\) \(y, z\), so nothing was written/);
  });

  it("names Creem's refusals and the holds apart", async () => {
    const refused = productItem("x", {
      status: "failed",
      error: { code: "invalid_request", message: "Refused.", status: 422 },
    });
    await expect(stopped([refused, held("y", "discount_last_product")])).rejects.toThrow(
      /^Creem's check refused 1 item\(s\) \(x\) and the migrator held 1 item\(s\) \(y\), so nothing was written/,
    );
  });
});
