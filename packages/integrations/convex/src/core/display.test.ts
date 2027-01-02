import { describe, expect, it } from "vitest";
import {
  formatIntervalSuffix,
  formatPrice,
  formatPriceWithInterval,
  formatUnitPrice,
  formatUnitPriceBreakdown,
  resolveProductIdForPlan,
  resolveProductPrice,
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

describe("formatPrice", () => {
  const expectedCurrency = (
    amount: number,
    currency: string,
    fractionDigits: number,
  ) =>
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(amount / 100);

  it("formats fractional amounts with two fraction digits and keeps whole amounts compact", () => {
    expect(formatPrice(950, "USD")).toBe(expectedCurrency(950, "USD", 2));
    expect(formatPrice(1990, "EUR")).toBe(expectedCurrency(1990, "EUR", 2));
    expect(formatPrice(50, "USD")).toBe(expectedCurrency(50, "USD", 2));
    expect(formatPrice(-950, "USD")).toBe(expectedCurrency(-950, "USD", 2));
    expect(formatPrice(999, "USD")).toBe(expectedCurrency(999, "USD", 2));
    expect(formatPrice(3000, "USD")).toBe(expectedCurrency(3000, "USD", 0));
    expect(formatPrice(-3000, "USD")).toBe(expectedCurrency(-3000, "USD", 0));
    expect(formatPrice(0, "USD")).toBe(expectedCurrency(0, "USD", 0));
  });

  it("delegates to a custom formatCurrency callback when provided", () => {
    expect(
      formatPrice(
        950,
        "USD",
        ({ amount, currency }) => `${amount}:${currency}`,
      ),
    ).toBe("950:USD");
  });

  it("formats product intervals and unit breakdowns consistently", () => {
    const products = [
      {
        id: "prod_tenth",
        price: 950,
        currency: "USD",
        billingPeriod: "every-month",
      },
      {
        id: "prod_free",
        price: 0,
        currency: "USD",
      },
    ];

    expect(resolveProductPrice(undefined, [])).toBeNull();
    expect(resolveProductPrice("prod_free", products)).toEqual({
      formatted: expectedCurrency(0, "USD", 0),
      interval: undefined,
    });
    expect(formatPriceWithInterval("prod_tenth", products)).toBe(
      `${expectedCurrency(950, "USD", 2)}/mo`,
    );
    expect(formatUnitPrice("prod_tenth", products, 1)).toBe(
      `${expectedCurrency(950, "USD", 2)}/mo`,
    );
    expect(formatUnitPrice("prod_tenth", products, 3)).toBe(
      `${expectedCurrency(950, "USD", 2)}/mo × 3 units`,
    );
    expect(formatUnitPriceBreakdown("prod_tenth", products, 3)).toEqual({
      total: `${expectedCurrency(2850, "USD", 2)}/mo`,
      calculation: `${expectedCurrency(950, "USD", 2)}/mo × 3 units`,
    });
    expect(formatUnitPriceBreakdown("prod_tenth", products, 2)).toEqual({
      total: `${expectedCurrency(1900, "USD", 0)}/mo`,
      calculation: `${expectedCurrency(950, "USD", 2)}/mo × 2 units`,
    });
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
