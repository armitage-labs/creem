<!--
  @component
  Grid of pricing cards with an optional billing-cycle toggle.

  This is what `Subscription.Root` renders when you pass it no children, and it
  takes plain props rather than reading the provider, so you rarely need it
  directly. For custom cards compose `Subscription.Item` with its parts.
-->
<script lang="ts">
  import IntervalSelector from "./IntervalSelector.svelte";
  import PricingCard from "./PricingCard.svelte";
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
  import { SvelteSet } from "svelte/reactivity";
  import {
    pricingSectionGridClasses,
    pricingSectionTrialGridClasses,
  } from "../../core/gridColumns.js";

  interface Props {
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
    className?: string;
    /** Render the grid, the cycle toggle and every card with only the classes you pass. */
    unstyled?: boolean;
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
  }

  let {
    plans = [],
    activePlanId = null,
    selectedCycle = undefined,
    products = [],
    subscriptionProductId = null,
    subscriptionStatus = null,
    subscriptionTrialEnd = null,
    scheduledUpdate = null,
    scheduledEffectiveDate = null,
    units = undefined,
    showUnitPicker = false,
    showCycleToggle = true,
    cycleBadges = undefined,
    columns = "auto",
    subscribedUnits = null,
    isGroupSubscribed = false,
    disableCheckout = false,
    disableSwitch = false,
    disableUnits = false,
    className = "",
    unstyled = false,
    onCycleChange,
    onCheckout,
    onSwitchPlan,
    onUpdateUnits,
    onContactSales,
    onCancelSubscription,
    labels = defaultBillingLabels,
    formatCurrency = undefined,
  }: Props = $props();

  const toUniqueCycles = (entries: UIPlanEntry[]) => {
    const set = new SvelteSet<RecurringCycle>();
    for (const plan of entries) {
      for (const cycle of plan.billingCycles ?? []) {
        set.add(cycle);
      }
    }
    return Array.from(set);
  };

  const primaryPlans = $derived(plans.filter((plan) => plan.category !== "trial"));
  const trialPlans = $derived(plans.filter((plan) => plan.category === "trial"));
  const availableCycles = $derived(toUniqueCycles(primaryPlans));
  const hasEnterprisePlan = $derived(primaryPlans.some((plan) => plan.category === "enterprise"));
  const effectiveCycle = $derived(selectedCycle ?? availableCycles[0]);
  const showToggle = $derived(showCycleToggle && availableCycles.length > 1);
  // Only the section knows whether a sibling plan offers a trial, so it decides
  // whether every card reserves the caption row under its CTA. Each grid is its
  // own alignment context, so the two grids are measured separately.
  const reservesTrialCaption = (group: UIPlanEntry[]) =>
    group.some((candidate) => (candidate.trialDays ?? 0) > 0);
  const reserveTrialCaption = $derived(reservesTrialCaption(primaryPlans));
  const reserveTrialCaptionForTrials = $derived(reservesTrialCaption(trialPlans));

  const gridClass = $derived(
    unstyled
      ? ""
      : pricingSectionGridClasses(columns, {
          count: primaryPlans.length,
          showUnitPicker,
          hasEnterprise: hasEnterprisePlan,
        }),
  );
</script>

<section class={className}>
  {#if showToggle}
      <IntervalSelector
        cycles={availableCycles}
        value={effectiveCycle}
        {cycleBadges}
        onValueChange={onCycleChange}
        {labels}
        {unstyled}
        class={unstyled ? "" : "creem-base:mb-6"}
      />
  {/if}

  <div class={gridClass}>
    {#each primaryPlans as plan (plan.planId)}
      <PricingCard
        {plan}
        selectedCycle={effectiveCycle}
        {activePlanId}
        {subscriptionProductId}
        {subscriptionStatus}
        {subscriptionTrialEnd}
        {scheduledUpdate}
        {scheduledEffectiveDate}
        {products}
        {units}
        {showUnitPicker}
        {reserveTrialCaption}
        {subscribedUnits}
        {isGroupSubscribed}
        {disableCheckout}
        {disableSwitch}
        {disableUnits}
        {onCheckout}
        {onSwitchPlan}
        {onUpdateUnits}
        {onContactSales}
        {onCancelSubscription}
        {labels}
        {formatCurrency}
        {unstyled}
      />
    {/each}
  </div>

  {#if trialPlans.length > 0}
    <div class={unstyled ? "" : pricingSectionTrialGridClasses}>
      {#each trialPlans as plan (plan.planId)}
        <PricingCard
          {plan}
          selectedCycle={effectiveCycle}
          {activePlanId}
          {subscriptionProductId}
          {subscriptionStatus}
          {subscriptionTrialEnd}
          {scheduledUpdate}
          {scheduledEffectiveDate}
          {products}
          {units}
          {showUnitPicker}
          reserveTrialCaption={reserveTrialCaptionForTrials}
          {subscribedUnits}
          {isGroupSubscribed}
          {disableCheckout}
          {disableSwitch}
          {disableUnits}
          {onCheckout}
          {onSwitchPlan}
          {onUpdateUnits}
          {onContactSales}
          {onCancelSubscription}
          {labels}
          {formatCurrency}
          {unstyled}
        />
      {/each}
    </div>
  {/if}
</section>
