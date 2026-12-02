import { describe, it, expect } from "vitest";
import { selectLeavingOut, type PromoteItem } from "../src/lib/catalog/promote";

/** ENG-3551: the select of promote's "leave … out" way past a possible rename. */
describe("selectLeavingOut", () => {
  const product = (n: number): PromoteItem =>
    ({ kind: "product", testId: `prod_t${n}`, liveId: null, result: "created" }) as PromoteItem;
  const products = (count: number) => Array.from({ length: count }, (_, i) => product(i + 1));

  it("lists the other ids of a kind that took all", () => {
    expect(selectLeavingOut({ products: "all" }, products(3), new Set(["prod_t2"]))).toEqual({
      products: ["prod_t1", "prod_t3"],
    });
  });

  it("lists up to the 1,000 ids a kind's select takes", () => {
    const select = selectLeavingOut({ products: "all" }, products(1001), new Set(["prod_t1"]));
    expect(select?.products).toHaveLength(1000);
  });

  it("offers no select when a kind would list more than the 1,000 ids Creem accepts", () => {
    // Creem answers 400 for a list over MAX_PROMOTE_SELECTED_IDS: that way out would fail.
    expect(selectLeavingOut({ products: "all" }, products(1002), new Set(["prod_t1"]))).toBeNull();
  });
});
