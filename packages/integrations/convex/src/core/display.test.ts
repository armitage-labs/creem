import { describe, expect, it } from "vitest";
import {
  formatIntervalSuffix,
  resolveProductIdForPlan,
  splitPriceLabel,
} from "./display.js";
import type { UIPlanEntry } from "./types.js";

describe("display helpers", () => {
  it("resolves product IDs only from canonical catalog cycle keys", () => {
    const plan: UIPlanEntry = {
      planId: "pro",
      category: "paid",
      creemProductIds: {
        "every-month": "prod_month",
        monthly: "prod_alias",
      },
    };

    expect(resolveProductIdForPlan(plan, "every-month")).toBe("prod_month");
    expect(resolveProductIdForPlan(plan, "every-year")).toBe("prod_month");
  });

  it("formats interval suffixes only for canonical Creem intervals", () => {
    expect(formatIntervalSuffix("every-month")).toBe("/mo");
    expect(formatIntervalSuffix("monthly")).toBe("");
    expect(formatIntervalSuffix("annual")).toBe("");
  });
});

describe("splitPriceLabel", () => {
  it.each([
    ["$30/mo", { main: "$30", suffix: "/mo", tail: "" }],
    ["$30 /mo", { main: "$30", suffix: "/mo", tail: "" }],
    ["€1.234,56/yr", { main: "€1.234,56", suffix: "/yr", tail: "" }],
    ["$10/mo × 3 units", { main: "$10", suffix: "/mo", tail: "× 3 units" }],
    ["$5/MO after", { main: "$5", suffix: "/MO", tail: "after" }],
    ["a/b/c", { main: "a", suffix: "/b", tail: "/c" }],
    ["/mo", { main: "", suffix: "/mo", tail: "" }],
    ["$30", { main: "$30", suffix: null, tail: "" }],
    ["$5/ mo", { main: "$5/ mo", suffix: null, tail: "" }],
    ["x / y", { main: "x / y", suffix: null, tail: "" }],
    ["$30/mo\nnext", { main: "$30/mo\nnext", suffix: null, tail: "" }],
  ])("splits %j", (label, expected) => {
    expect(splitPriceLabel(label)).toEqual(expected);
  });

  it("returns null for no label", () => {
    expect(splitPriceLabel(null)).toBeNull();
    expect(splitPriceLabel("")).toBeNull();
  });

  it("stays fast on a long label of slashes and digits", () => {
    const label = "/0" + "00".repeat(50000);
    const started = performance.now();
    const split = splitPriceLabel(label + " ");
    expect(performance.now() - started).toBeLessThan(100);
    expect(split).toEqual({ main: "", suffix: label, tail: "" });
    expect(splitPriceLabel("/" + "/0".repeat(50000) + "!")?.main).toBe("/");
  });
});
