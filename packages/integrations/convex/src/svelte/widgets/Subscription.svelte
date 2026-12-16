<script lang="ts">
  import { getContext, untrack } from "svelte";
  import type { RecurringCycle } from "../../core/types.js";
  import {
    SUBSCRIPTION_CONTEXT_KEY,
    type SubscriptionContextValue,
  } from "./subscriptionContext.js";
  import PricingCard from "../primitives/PricingCard.svelte";

  type BaseProps = {
    /** Unique plan ID. Defaults to first product ID or the plan type when omitted. */
    planId?: string;
    /** Display title. Defaults to catalog entry or synced Creem product name. */
    title?: string;
    /** Display description. Defaults to catalog entry or synced Creem product description. */
    description?: string;
    /** Optional pricing group ID used by group selectors. */
    groupId?: string;
    /** Optional display label for `groupId`. */
    groupTitle?: string;
    /** Whether this plan should render as recommended. */
    recommended?: boolean;
    /** Class of the card frame. It wins over the defaults. */
    class?: string;
    /**
     * The card's parts (`Subscription.Item*`) and markup of your own, in the
     * card frame. Without children the card renders its default parts.
     */
    children?: import("svelte").Snippet;
  };

  type Props =
    | (BaseProps & { type?: undefined; productIds?: undefined; contactUrl?: string })
    | (BaseProps & { type: "free"; productIds?: undefined; contactUrl?: string })
    | (BaseProps & { type: "single"; productIds?: Partial<Record<RecurringCycle, string>>; contactUrl?: string })
    | (BaseProps & { type: "unit-based"; productIds?: Partial<Record<RecurringCycle, string>>; contactUrl?: string })
    | (BaseProps & { type: "enterprise"; productIds?: undefined; contactUrl: string });

  let {
    planId = undefined,
    type = undefined,
    title = undefined,
    description = undefined,
    groupId = undefined,
    groupTitle = undefined,
    contactUrl = undefined,
    recommended = undefined,
    productIds = undefined,
    class: className = undefined,
    children,
  }: Props = $props();

  // Must be used inside a <Subscription.Root>
  const rootContext = getContext<SubscriptionContextValue | undefined>(
    SUBSCRIPTION_CONTEXT_KEY,
  );
  const resolvedPlanId = $derived(
    planId ?? Object.values(productIds ?? {})[0] ?? type,
  );

  if (rootContext) {
    $effect(() => {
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
        productIds,
      };
      const unregister = untrack(() => rootContext.registerPlan(registration));
      return () => untrack(unregister);
    });
  }

  const plan = $derived(
    resolvedPlanId && rootContext ? rootContext.getPlan(resolvedPlanId) : undefined,
  );
  const visible = $derived(
    resolvedPlanId && rootContext ? rootContext.isPlanVisible(resolvedPlanId) : false,
  );
</script>

{#if rootContext && plan && visible}
  <PricingCard
    {plan}
    selectedCycle={rootContext.getSelectedCycle()}
    activePlanId={rootContext.getActivePlanId()}
    subscriptionProductId={rootContext.getSubscriptionProductId()}
    subscriptionStatus={rootContext.getSubscriptionStatus()}
    subscriptionTrialEnd={rootContext.getSubscriptionTrialEnd()}
    scheduledUpdate={rootContext.getScheduledUpdate()}
    scheduledEffectiveDate={rootContext.getScheduledEffectiveDate()}
    products={rootContext.getProducts()}
    units={rootContext.getUnits()}
    showUnitPicker={rootContext.getShowUnitPicker()}
    reserveTrialCaption={rootContext.getReserveTrialCaption(plan)}
    subscribedUnits={rootContext.getSubscribedUnits()}
    isGroupSubscribed={rootContext.getIsGroupSubscribed()}
    disableCheckout={rootContext.getDisableCheckout()}
    disableSwitch={rootContext.getDisableSwitch()}
    disableUnits={rootContext.getDisableUnits()}
    canSwitchPlan={rootContext.getCanSwitchPlan()}
    canActivatePlan={rootContext.getCanActivatePlan()}
    {className}
    unstyled={rootContext.getUnstyled()}
    classes={rootContext.getClasses()}
    onCheckout={(payload) => rootContext.checkout(payload)}
    onSwitchPlan={rootContext.switchPlan}
    onUpdateUnits={rootContext.updateUnits}
    onCancelSubscription={rootContext.cancelSubscription}
    labels={rootContext.getLabels()}
    formatCurrency={rootContext.formatCurrency}
    {children}
  />
{/if}
