import type { UIPlanEntry } from "./types.js";

/** Preferred pricing column count, as accepted by `<Subscription.Root columns>`. */
export type PricingColumns = "auto" | 1 | 2 | 3 | 4;

const COLUMN_CLASSES: Record<Exclude<PricingColumns, "auto">, string> = {
  1: "creem-base:grid-cols-1",
  2: "creem-base:grid-cols-1 sm:creem-base:grid-cols-2",
  3: "creem-base:grid-cols-1 sm:creem-base:grid-cols-2 md:creem-base:grid-cols-3",
  4: "creem-base:grid-cols-1 sm:creem-base:grid-cols-2 md:creem-base:grid-cols-3 xl:creem-base:grid-cols-4",
};

/** What the default section's `"auto"` columns depend on. */
export type PricingSectionLayout = {
  /** Paid plans (every plan but trial ones) shown in the main grid. */
  count: number;
  showUnitPicker: boolean;
  hasEnterprise: boolean;
};

/**
 * The default section shows trial plans in their own grid below the others.
 * Each grid lines up its own cards.
 */
export const isTrialPlan = (plan: Pick<UIPlanEntry, "category">): boolean =>
  plan.category === "trial";

export const pricingSectionLayout = (
  plans: readonly UIPlanEntry[],
  showUnitPicker: boolean,
): PricingSectionLayout => {
  const primary = plans.filter((plan) => !isTrialPlan(plan));
  return {
    count: primary.length,
    showUnitPicker,
    hasEnterprise: primary.some((plan) => plan.category === "enterprise"),
  };
};

/**
 * Whether a card keeps an empty trial caption row: some card in its grid (the
 * trial plans' grid, or the main one) offers a trial.
 */
export const reservesTrialCaption = (
  plans: readonly UIPlanEntry[],
  plan: Pick<UIPlanEntry, "category">,
): boolean =>
  plans.some(
    (candidate) =>
      isTrialPlan(candidate) === isTrialPlan(plan) &&
      (candidate.trialDays ?? 0) > 0,
  );

/**
 * Grid classes for the default section's main grid and `<Subscription.Grid>`.
 *
 * `"auto"` narrows to two columns when a unit picker is shown or there are two
 * or fewer plans, and widens to four next to an enterprise plan.
 */
export const pricingSectionGridClasses = (
  columns: PricingColumns,
  plans: PricingSectionLayout,
): string => {
  const resolved: Exclude<PricingColumns, "auto"> =
    columns !== "auto"
      ? columns
      : plans.showUnitPicker || plans.count <= 2
        ? 2
        : plans.hasEnterprise
          ? 4
          : 3;
  return `creem-base:grid creem-base:gap-1 ${COLUMN_CLASSES[resolved]}`;
};

/** Classes of the grid that holds the trial plans under the paid ones. */
export const pricingSectionTrialGridClasses =
  "creem-base:mt-8 creem-base:grid creem-base:gap-1";
