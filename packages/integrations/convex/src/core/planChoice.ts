import { defaultBillingLabels, type BillingLabels } from "./i18n.js";
import type { RecurringCycle, UIPlanEntry } from "./types.js";

/** One option of the plan choice (`layout="choice"`). */
export type PlanChoiceOption = {
  plan: UIPlanEntry;
  /** The Creem product a checkout of this plan buys at the selected cycle. */
  productId: string;
  /**
   * One of the entity's active subscriptions is to this plan, at any of its
   * cycles: shown, not choosable, so the choice never sells it again.
   */
  current: boolean;
};

const hasCheckout = (plan: UIPlanEntry) =>
  plan.category !== "free" &&
  plan.category !== "trial" &&
  plan.category !== "enterprise";

const mappedCycles = (plans: readonly UIPlanEntry[]): RecurringCycle[] => {
  const cycles = new Set<RecurringCycle>();
  for (const plan of plans) {
    for (const [cycle, productId] of Object.entries(
      plan.creemProductIds ?? {},
    )) {
      if (productId) cycles.add(cycle as RecurringCycle);
    }
  }
  return Array.from(cycles);
};

const isSubscribed = (
  plan: UIPlanEntry,
  subscribedProductIds: readonly string[],
) =>
  Object.values(plan.creemProductIds ?? {}).some((id) =>
    subscribedProductIds.includes(id),
  );

/**
 * Whether the plan choice would sell this product now: it belongs to a plan
 * the choice offers, and no active subscription is to that plan at any cycle.
 * A saved checkout resumes in the choice layout only then.
 */
export const choiceSells = (
  plans: readonly UIPlanEntry[],
  productId: string,
  subscribedProductIds: readonly string[],
): boolean =>
  plans
    .filter(hasCheckout)
    .some(
      (plan) =>
        Object.values(plan.creemProductIds ?? {}).includes(productId) &&
        !isSubscribed(plan, subscribedProductIds),
    );

/**
 * The cycles the plan choice can sell: every cycle, `"custom"` included, that
 * a plan without an active subscription maps to a Creem product. The choice
 * layout's interval selector and default cycle come from these, so it never
 * opens on a cycle with nothing to buy. When every plan is subscribed, the
 * cycles of all plans, so their current-plan badges still show.
 */
export const choiceCycles = (
  plans: readonly UIPlanEntry[],
  subscribedProductIds: readonly string[] = [],
): RecurringCycle[] => {
  const withCheckout = plans.filter(hasCheckout);
  const purchasable = mappedCycles(
    withCheckout.filter((plan) => !isSubscribed(plan, subscribedProductIds)),
  );
  return purchasable.length > 0 ? purchasable : mappedCycles(withCheckout);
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
  subscribedProductIds: readonly string[] = [],
): PlanChoiceOption[] =>
  plans.filter(hasCheckout).flatMap((plan) => {
    const productIds = plan.creemProductIds ?? {};
    const productId = productIds[selectedCycle ?? "custom"];
    if (productId === undefined) return [];
    const current = isSubscribed(plan, subscribedProductIds);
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
