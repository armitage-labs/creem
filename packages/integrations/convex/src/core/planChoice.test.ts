import { describe, expect, it } from "vitest";
import {
  checkoutPayload,
  choiceCycles,
  choosablePlans,
  initialChoice,
} from "./planChoice.js";
import type { UIPlanEntry } from "./types.js";

const plan = (planId: string, extra: Partial<UIPlanEntry> = {}): UIPlanEntry =>
  ({
    planId,
    category: "paid",
    billingCycles: ["every-month", "every-year"],
    creemProductIds: {
      "every-month": `${planId}_monthly`,
      "every-year": `${planId}_yearly`,
    },
    ...extra,
  }) as UIPlanEntry;

describe("choosablePlans", () => {
  it("offers the paid plans with their product at the selected cycle", () => {
    const options = choosablePlans(
      [
        plan("free", { category: "free", creemProductIds: undefined }),
        plan("trial", { category: "trial" }),
        plan("basic"),
        plan("pro"),
        plan("enterprise", { category: "enterprise" }),
      ],
      "every-year",
    );
    expect(
      options.map((option) => [option.plan.planId, option.productId]),
    ).toEqual([
      ["basic", "basic_yearly"],
      ["pro", "pro_yearly"],
    ]);
  });

  it("marks the subscribed product as current", () => {
    const options = choosablePlans(
      [plan("basic"), plan("pro")],
      "every-month",
      ["pro_monthly"],
    );
    expect(options.map((option) => option.current)).toEqual([false, true]);
  });
});

describe("choosablePlans for a cycle", () => {
  it("never offers a plan with another cycle's product", () => {
    const monthlyOnly = plan("starter", {
      billingCycles: ["every-month"],
      creemProductIds: { "every-month": "starter_monthly" },
    });
    expect(
      choosablePlans([monthlyOnly, plan("pro")], "every-year").map(
        (option) => option.productId,
      ),
    ).toEqual(["pro_yearly"]);
  });

  it("marks the subscribed plan current at every cycle, so it isn't sold again", () => {
    const options = choosablePlans([plan("basic"), plan("pro")], "every-year", [
      "pro_monthly",
    ]);
    expect(
      options.map((option) => [option.plan.planId, option.current]),
    ).toEqual([
      ["basic", false],
      ["pro", true],
    ]);
    expect(initialChoice(options, "pro")).toBe("basic");
  });

  it("takes one-time products when no cycle is selected", () => {
    const lifetime = plan("lifetime", {
      billingType: "onetime",
      creemProductIds: { custom: "lifetime_once" },
    });
    expect(
      choosablePlans([lifetime, plan("pro")], undefined).map(
        (option) => option.productId,
      ),
    ).toEqual(["lifetime_once"]);
  });
});

describe("several active subscriptions", () => {
  it("marks every subscribed plan current, at every cycle", () => {
    const options = choosablePlans(
      [plan("basic"), plan("pro"), plan("max")],
      "every-year",
      ["basic_monthly", "max_yearly"],
    );
    expect(
      options.map((option) => [option.plan.planId, option.current]),
    ).toEqual([
      ["basic", true],
      ["pro", false],
      ["max", true],
    ]);
    expect(initialChoice(options)).toBe("pro");
  });
});

describe("choiceCycles", () => {
  it("takes only cycles a paid plan maps, never a trial's", () => {
    const trial = plan("trial", {
      category: "trial",
      creemProductIds: { "every-month": "trial_monthly" },
    });
    const yearly = plan("yearly", {
      creemProductIds: { "every-year": "yearly_yearly" },
    });
    expect(choiceCycles([trial, yearly])).toEqual(["every-year"]);
  });

  it("leaves out cycles whose plans are all subscribed", () => {
    const annual = plan("annual", {
      creemProductIds: { "every-year": "annual_yearly" },
    });
    const monthly = (planId: string) =>
      plan(planId, { creemProductIds: { "every-month": `${planId}_monthly` } });
    expect(
      choiceCycles(
        [monthly("basic"), monthly("pro"), annual],
        ["basic_monthly", "pro_monthly"],
      ),
    ).toEqual(["every-year"]);
    expect(choiceCycles([monthly("basic")], ["basic_monthly"])).toEqual([
      "every-month",
    ]);
  });

  it("includes custom for one-time plans", () => {
    const lifetime = plan("lifetime", {
      billingType: "onetime",
      creemProductIds: { custom: "lifetime_once" },
    });
    expect(choiceCycles([lifetime])).toEqual(["custom"]);
  });
});

describe("initialChoice", () => {
  const options = choosablePlans(
    [plan("basic"), plan("pro", { recommended: true }), plan("max")],
    "every-month",
    ["basic_monthly"],
  );

  it("takes the requested plan, else the recommended one", () => {
    expect(initialChoice(options, "max")).toBe("max");
    expect(initialChoice(options)).toBe("pro");
  });

  it("never starts on the current plan", () => {
    expect(initialChoice(options, "basic")).toBe("pro");
    expect(
      initialChoice(
        choosablePlans([plan("basic")], "every-month", ["basic_monthly"]),
      ),
    ).toBeNull();
  });
});

describe("checkoutPayload", () => {
  it("adds the units for a unit-based plan only", () => {
    const seats = plan("seats", { pricingModel: "unit" });
    const basic = plan("basic");
    expect(checkoutPayload(seats, "seats_monthly", 4)).toEqual({
      plan: seats,
      productId: "seats_monthly",
      units: 4,
    });
    expect(checkoutPayload(basic, "basic_monthly", 4)).toEqual({
      plan: basic,
      productId: "basic_monthly",
    });
    expect(checkoutPayload(seats, "seats_monthly")).not.toHaveProperty("units");
  });
});
