import { useContext, useEffect, type PropsWithChildren } from "react";
import type { RecurringCycle } from "../../core/types.js";
import { SubscriptionContext } from "./subscriptionContext.js";
import { PricingCard } from "../primitives/PricingCard.js";

type BaseProps = {
  planId?: string;
  title?: string;
  description?: string;
  groupId?: string;
  groupTitle?: string;
  recommended?: boolean;
  /** Class of the card frame. It wins over the defaults. */
  className?: string;
  class?: string;
};

type Props =
  | (BaseProps & {
      type?: undefined;
      productIds?: undefined;
      contactUrl?: string;
    })
  | (BaseProps & {
      type: "free";
      productIds?: undefined;
      contactUrl?: string;
    })
  | (BaseProps & {
      type: "single";
      productIds?: Partial<Record<RecurringCycle, string>>;
      contactUrl?: string;
    })
  | (BaseProps & {
      type: "unit-based";
      productIds?: Partial<Record<RecurringCycle, string>>;
      contactUrl?: string;
    })
  | (BaseProps & {
      type: "enterprise";
      productIds?: undefined;
      contactUrl: string;
    });

/**
 * One plan card, registered with `Subscription.Root`.
 *
 * Without children it renders the default card. With children it renders
 * them in the same card frame: list the `Subscription.Item*` parts to reorder
 * or leave some out, and add markup of your own between them.
 */
export const SubscriptionItem = ({
  planId,
  type,
  title,
  description,
  groupId,
  groupTitle,
  contactUrl,
  recommended,
  productIds,
  className,
  class: classProp,
  children,
}: PropsWithChildren<Props>) => {
  const rootContext = useContext(SubscriptionContext);
  const resolvedClassName = className ?? classProp;
  const resolvedPlanId = planId ?? Object.values(productIds ?? {})[0] ?? type;

  // `productIds` is written inline (`productIds={{ "every-month": "prod_x" }}`),
  // so its identity changes on every parent render. Depending on the object
  // itself would re-register this plan on every render, churning root state and
  // re-rendering every consumer. Compare by value instead.
  const productIdsKey = JSON.stringify(productIds ?? null);

  // Depend on the stable `registerPlan`, never on `rootContext` itself. The
  // root memoizes its context value over derived state including `plans`, which
  // is recomputed from `registeredPlans` — so registering here would change the
  // context identity, re-run this effect, unregister/re-register, and spin
  // forever. `registerPlan` is `useCallback(..., [])`, so it is safe to depend on.
  const registerPlan = rootContext?.registerPlan;

  useEffect(() => {
    if (!registerPlan) return;
    if (!resolvedPlanId) return;
    const registration = {
      planId: resolvedPlanId,
      type,
      title,
      description,
      groupId,
      groupTitle,
      contactUrl,
      recommended,
      productIds: productIdsKey
        ? (JSON.parse(productIdsKey) as typeof productIds)
        : undefined,
    };
    const unregister = registerPlan(registration);
    return unregister;
  }, [
    registerPlan,
    planId,
    type,
    title,
    description,
    groupId,
    groupTitle,
    contactUrl,
    recommended,
    productIdsKey,
    resolvedPlanId,
  ]);

  const plan = resolvedPlanId
    ? rootContext?.getPlan(resolvedPlanId)
    : undefined;
  const visible = resolvedPlanId
    ? (rootContext?.isPlanVisible(resolvedPlanId) ?? false)
    : false;

  if (!rootContext || !plan || !visible) return null;

  return (
    <PricingCard
      plan={plan}
      selectedCycle={rootContext.selectedCycle}
      activePlanId={rootContext.activePlanId}
      subscriptionProductId={rootContext.subscriptionProductId}
      subscriptionStatus={rootContext.subscriptionStatus}
      subscriptionTrialEnd={rootContext.subscriptionTrialEnd}
      scheduledUpdate={rootContext.scheduledUpdate}
      scheduledEffectiveDate={rootContext.scheduledEffectiveDate}
      products={rootContext.products}
      units={rootContext.units}
      showUnitPicker={rootContext.showUnitPicker}
      reserveTrialCaption={rootContext.reserveTrialCaption(plan)}
      subscribedUnits={rootContext.subscribedUnits}
      isGroupSubscribed={rootContext.isGroupSubscribed}
      disableCheckout={rootContext.disableCheckout}
      disableSwitch={rootContext.disableSwitch}
      disableUnits={rootContext.disableUnits}
      canSwitchPlan={rootContext.canSwitchPlan}
      canActivatePlan={rootContext.canActivatePlan}
      className={resolvedClassName}
      unstyled={rootContext.unstyled}
      classNames={rootContext.classes}
      onCheckout={rootContext.checkout}
      onSwitchPlan={rootContext.switchPlan}
      onUpdateUnits={rootContext.updateUnits}
      onCancelSubscription={rootContext.cancelSubscription}
      labels={rootContext.labels}
      formatCurrency={rootContext.formatCurrency}
    >
      {children}
    </PricingCard>
  );
};
