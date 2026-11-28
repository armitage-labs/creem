import { defaultBillingLabels, type BillingLabels } from "./i18n.js";
import type { RecurringCycle, UIPlanEntry } from "./types.js";

/** One option of the plan choice (`layout="choice"`). */
export type PlanChoiceOption = {
  plan: UIPlanEntry;
  /** The Creem product a checkout of this plan buys at the selected cycle. */
  productId: string;
  /**
   * The entity is subscribed to this plan, at any of its cycles: shown, not
   * choosable, so the choice never sells the current tier again.
   */
  current: boolean;
};

/**
 * The plans a person can check out from a single choice: the plans with a
 * Creem product for exactly the selected cycle (`"custom"`, one-time products,
 * when none is selected). Free, trial and enterprise plans, and plans without
 * a product for that cycle, have no checkout here and are left out; unlike the
 * cards, a plan is never offered with another cycle's product.
 */
export const choosablePlans = (
  plans: readonly UIPlanEntry[],
  selectedCycle: RecurringCycle | undefined,
  subscriptionProductId: string | null = null,
): PlanChoiceOption[] =>
  plans
    .filter(
      (plan) =>
        plan.category !== "free" &&
        plan.category !== "trial" &&
        plan.category !== "enterprise",
    )
    .flatMap((plan) => {
      const productIds = plan.creemProductIds ?? {};
      const productId = productIds[selectedCycle ?? "custom"];
      if (productId === undefined) return [];
      const current =
        subscriptionProductId !== null &&
        Object.values(productIds).includes(subscriptionProductId);
      return [{ plan, productId, current }];
    });

/**
 * The plan chosen at first: the requested one, else the recommended one, else
 * the first, never the current one, and only among the options offered. Null
 * when nothing can be chosen.
 */
export const initialChoice = (
  options: readonly PlanChoiceOption[],
  defaultPlanId?: string,
): string | null => {
  const open = options.filter((option) => !option.current);
  return (
    open.find((option) => option.plan.planId === defaultPlanId)?.plan.planId ??
    open.find((option) => option.plan.recommended)?.plan.planId ??
    open[0]?.plan.planId ??
    null
  );
};

/**
 * What the plan choice checks out: the plan and its product, plus the
 * quantity for a unit-based plan, as a card of that plan would send it.
 */
export const checkoutPayload = (
  plan: UIPlanEntry,
  productId: string,
  units?: number,
): { plan: UIPlanEntry; productId: string; units?: number } =>
  plan.pricingModel === "unit" && units !== undefined
    ? { plan, productId, units }
    : { plan, productId };

/**
 * The plan choice's own labels. They are optional in `BillingLabels`, so a
 * complete label object written before they existed still type-checks; a
 * missing one falls back to the English default.
 */
export const planChoiceLabels = (labels: BillingLabels) => ({
  continueToCheckout:
    labels.subscription.continueToCheckout ??
    defaultBillingLabels.subscription.continueToCheckout ??
    "Continue to checkout",
  choosePlan:
    labels.subscription.choosePlan ??
    defaultBillingLabels.subscription.choosePlan ??
    "Choose a plan",
});
