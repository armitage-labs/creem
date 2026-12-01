import { useMemo, type ReactNode } from "react";
import { IntervalSelector } from "./IntervalSelector.js";
import { PricingCard } from "./PricingCard.js";
import type {
  UIPlanEntry,
  RecurringCycle,
  ScheduledSubscriptionUpdate,
  SupportedRecurringCycle,
} from "../../core/types.js";
import {
  defaultBillingLabels,
  type BillingCurrencyFormatInput,
  type BillingLabels,
} from "../../core/i18n.js";
import type { ConnectedProduct } from "../widgets/types.js";
import {
  isTrialPlan,
  pricingSectionGridClasses,
  pricingSectionLayout,
  pricingSectionTrialGridClasses,
  reservesTrialCaption,
} from "../../core/gridColumns.js";
import type { PlanCardPartClasses } from "../../core/planCardClasses.js";

/**
 * Grid of pricing cards with an optional billing-cycle toggle.
 *
 * This is what `Subscription.Root` renders when you pass it no children, and it
 * takes plain props rather than reading the provider, so you rarely need it
 * directly. For custom cards compose `Subscription.Item` with its parts.
 */
export const PricingSection = ({
  plans = [],
  activePlanId,
  selectedCycle,
  products = [],
  subscriptionProductId,
  subscriptionStatus,
  subscriptionTrialEnd,
  scheduledUpdate,
  scheduledEffectiveDate,
  units,
  showUnitPicker = false,
  showCycleToggle = true,
  cycleBadges,
  columns = "auto",
  subscribedUnits,
  isGroupSubscribed = false,
  disableCheckout = false,
  disableSwitch = false,
  disableUnits = false,
  canSwitchPlan,
  canActivatePlan,
  className = "",
  unstyled = false,
  classNames,
  onCycleChange,
  onCheckout,
  onSwitchPlan,
  onUpdateUnits,
  onContactSales,
  onCancelSubscription,
  labels = defaultBillingLabels,
  formatCurrency,
  renderItem,
}: {
  plans?: UIPlanEntry[];
  activePlanId?: string | null;
  selectedCycle?: RecurringCycle;
  products?: ConnectedProduct[];
  subscriptionProductId?: string | null;
  subscriptionStatus?: string | null;
  subscriptionTrialEnd?: string | null;
  scheduledUpdate?: ScheduledSubscriptionUpdate | null;
  scheduledEffectiveDate?: string | null;
  units?: number;
  showUnitPicker?: boolean;
  showCycleToggle?: boolean;
  cycleBadges?: Partial<Record<SupportedRecurringCycle, string>>;
  columns?: "auto" | 1 | 2 | 3 | 4;
  subscribedUnits?: number | null;
  isGroupSubscribed?: boolean;
  disableCheckout?: boolean;
  disableSwitch?: boolean;
  disableUnits?: boolean;
  /**
   * The subscription can be switched (`subscriptions.update`). Defaults to
   * having `onSwitchPlan`.
   */
  canSwitchPlan?: boolean;
  /**
   * An app-owned plan can be activated (`plans.activate`). Defaults to having
   * `onSwitchPlan`.
   */
  canActivatePlan?: boolean;
  className?: string;
  /** Render the grid, the cycle toggle and every card with only the classes you pass. */
  unstyled?: boolean;
  /**
   * Classes for the parts of every card, keyed by part, such as
   * `{ price: { suffix: "…" }, badge: "…" }`. They land after the defaults,
   * and a part's own className replaces its entry.    */
  classNames?: PlanCardPartClasses;
  onCycleChange?: (cycle: RecurringCycle) => void;
  onCheckout?: (payload: {
    plan: UIPlanEntry;
    productId: string;
    units?: number;
  }) => Promise<void> | void;
  onSwitchPlan?: (payload: {
    plan: UIPlanEntry;
    productId?: string;
    appPlanId?: string;
    units?: number;
  }) => Promise<void> | void;
  onUpdateUnits?: (payload: { units: number }) => Promise<void> | void;
  onContactSales?: (payload: { plan: UIPlanEntry }) => Promise<void> | void;
  onCancelSubscription?: () => void;
  labels?: BillingLabels;
  formatCurrency?: (input: BillingCurrencyFormatInput) => string;
  /**
   * The parts of each card (`Subscription.Item*`), in place of the default
   * ones. The section keeps its selector, grids and alignment around them.
   */
  renderItem?: (plan: UIPlanEntry) => ReactNode;
}) => {
  const primaryPlans = useMemo(
    () => plans.filter((plan) => !isTrialPlan(plan)),
    [plans],
  );
  const trialPlans = useMemo(() => plans.filter(isTrialPlan), [plans]);

  const availableCycles = useMemo(() => {
    const set = new Set<RecurringCycle>();
    for (const plan of primaryPlans) {
      for (const cycle of plan.billingCycles ?? []) {
        set.add(cycle);
      }
    }
    return Array.from(set);
  }, [primaryPlans]);

  const effectiveCycle = selectedCycle ?? availableCycles[0];
  const showToggle = showCycleToggle && availableCycles.length > 1;
  const gridClass = unstyled
    ? ""
    : pricingSectionGridClasses(
        columns,
        pricingSectionLayout(plans, showUnitPicker),
      );

  // Each grid lines up its own cards, so each measures its own trial row.
  const card = (plan: UIPlanEntry) => (
    <PricingCard
      key={plan.planId}
      plan={plan}
      selectedCycle={effectiveCycle}
      activePlanId={activePlanId}
      subscriptionProductId={subscriptionProductId}
      subscriptionStatus={subscriptionStatus}
      subscriptionTrialEnd={subscriptionTrialEnd}
      scheduledUpdate={scheduledUpdate}
      scheduledEffectiveDate={scheduledEffectiveDate}
      products={products}
      units={units}
      showUnitPicker={showUnitPicker}
      reserveTrialCaption={reservesTrialCaption(plans, plan)}
      subscribedUnits={subscribedUnits}
      isGroupSubscribed={isGroupSubscribed}
      disableCheckout={disableCheckout}
      disableSwitch={disableSwitch}
      disableUnits={disableUnits}
      canSwitchPlan={canSwitchPlan}
      canActivatePlan={canActivatePlan}
      onCheckout={onCheckout}
      onSwitchPlan={onSwitchPlan}
      onUpdateUnits={onUpdateUnits}
      onContactSales={onContactSales}
      onCancelSubscription={onCancelSubscription}
      labels={labels}
      formatCurrency={formatCurrency}
      unstyled={unstyled}
      classNames={classNames}
    >
      {renderItem?.(plan)}
    </PricingCard>
  );

  return (
    <section className={className}>
      {showToggle && (
        <IntervalSelector
          cycles={availableCycles}
          value={effectiveCycle}
          cycleBadges={cycleBadges}
          onValueChange={onCycleChange}
          labels={labels}
          unstyled={unstyled}
          className={unstyled ? "" : "creem-base:mb-6"}
        />
      )}

      <div className={gridClass}>{primaryPlans.map(card)}</div>

      {trialPlans.length > 0 && (
        <div className={unstyled ? "" : pricingSectionTrialGridClasses}>
          {trialPlans.map(card)}
        </div>
      )}
    </section>
  );
};
