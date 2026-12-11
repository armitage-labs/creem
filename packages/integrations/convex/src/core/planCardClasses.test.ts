import { describe, expect, it } from "vitest";
import {
  partClass,
  paymentBannerClasses,
  paymentRecoveryButtonClasses,
  planCardActionsClass,
  planCardClasses,
} from "./planCardClasses.js";
import {
  pricingSectionGridClasses,
  pricingSectionLayout,
  pricingSectionTrialGridClasses,
  reservesTrialCaption,
} from "./gridColumns.js";
import type { UIPlanEntry } from "./types.js";

const leaves = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : Object.values(value as Record<string, unknown>).flatMap(leaves);

const tokens = (classes: string) =>
  classes.split(/\s+/).filter((token) => token.length > 0);

describe("plan card classes", () => {
  it("put every default in the base layer, so an app's class wins", () => {
    const all = [
      ...leaves(planCardClasses),
      planCardActionsClass({ reserveUnitActionHeight: true }),
      planCardActionsClass({ reserveUnitActionHeight: false }),
      pricingSectionGridClasses(4, {
        count: 4,
        showUnitPicker: false,
        hasEnterprise: true,
      }),
      pricingSectionTrialGridClasses,
      ...leaves(paymentBannerClasses),
      ...leaves(paymentRecoveryButtonClasses),
    ];
    for (const classes of all) {
      for (const token of tokens(classes)) {
        // `creem-prose` styles the Markdown inside the description.
        if (token === "creem-prose") continue;
        expect(token).toMatch(/^(\S+:)?creem-base:/);
      }
    }
  });

  it("puts the app's class after the defaults, or alone when unstyled", () => {
    expect(partClass(false, "creem-base:p-6", "p-2")).toBe(
      "creem-base:p-6 p-2",
    );
    expect(partClass(false, "creem-base:p-6", undefined)).toBe(
      "creem-base:p-6",
    );
    expect(partClass(true, "creem-base:p-6", "p-2")).toBe("p-2");
    expect(partClass(true, "creem-base:p-6", undefined)).toBe("");
  });

  it("reserves the action row, and the trial caption row where it is placed", () => {
    expect(planCardActionsClass({ reserveUnitActionHeight: false })).toContain(
      "creem-base:min-h-8 has-[[data-part=trial-caption]]:creem-base:min-h-[calc(2.5rem+var(--et-type-label-m-line-height-desktop))]",
    );
    expect(planCardActionsClass({ reserveUnitActionHeight: true })).toContain(
      "creem-base:min-h-[4.5rem] has-[[data-part=trial-caption]]:creem-base:min-h-[calc(5rem+var(--et-type-label-m-line-height-desktop))]",
    );
  });

  it("lays out the default grid by plan count, unit picker and enterprise plan", () => {
    const grid = (
      count: number,
      showUnitPicker = false,
      hasEnterprise = false,
    ) =>
      pricingSectionGridClasses("auto", {
        count,
        showUnitPicker,
        hasEnterprise,
      });
    expect(grid(2)).toContain("sm:creem-base:grid-cols-2");
    expect(grid(2)).not.toContain("md:creem-base:grid-cols-3");
    expect(grid(3)).toContain("md:creem-base:grid-cols-3");
    expect(grid(3, true)).not.toContain("md:creem-base:grid-cols-3");
    expect(grid(4, false, true)).toContain("xl:creem-base:grid-cols-4");
  });
});

describe("default section layout", () => {
  const plan = (category: string, trialDays?: number) =>
    ({ planId: category, category, trialDays }) as UIPlanEntry;

  it("counts the paid grid's plans and finds an enterprise plan there", () => {
    expect(
      pricingSectionLayout(
        [plan("paid"), plan("enterprise"), plan("trial")],
        true,
      ),
    ).toEqual({ count: 2, showUnitPicker: true, hasEnterprise: true });
  });

  it("reserves the trial caption row per grid", () => {
    const plans = [plan("paid", 14), plan("paid"), plan("trial")];
    expect(reservesTrialCaption(plans, plan("paid"))).toBe(true);
    expect(reservesTrialCaption(plans, plan("trial"))).toBe(false);
  });
});

describe("payment banner and recovery button classes", () => {
  it("read the theme's colour roles, no Tailwind palette", () => {
    for (const classes of leaves(paymentBannerClasses)) {
      expect(classes).not.toMatch(/(rose|red|amber|yellow|zinc)-\d/);
    }
  });

  it("give the banner its warning roles, and the error roles once blocked", () => {
    expect(paymentBannerClasses.warning).toContain(
      "creem-base:bg-warning-surface-subtle",
    );
    expect(paymentBannerClasses.blocked).toContain(
      "creem-base:bg-error-surface-subtle",
    );
  });

  // The way forward out of a failed payment, not a destructive action.
  it("make the recovery button the primary action, without error colours", () => {
    expect(tokens(paymentRecoveryButtonClasses.button)).toContain(
      "creem-base:button-filled",
    );
    expect(paymentRecoveryButtonClasses.button).not.toMatch(/error/);
  });
});
