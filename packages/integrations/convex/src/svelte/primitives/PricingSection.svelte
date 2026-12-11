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
  import type { Snippet } from "svelte";
  import type { PlanCardPartClasses } from "../../core/planCardClasses.js";
  import { SvelteSet } from "svelte/reactivity";
  import {
    isTrialPlan,
    pricingSectionGridClasses,
    pricingSectionLayout,
    pricingSectionTrialGridClasses,
    reservesTrialCaption,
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
     * Classes for the card's parts, keyed by part. A part's own class prop
     * replaces its entry.
     */
    classes?: PlanCardPartClasses;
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
    item?: Snippet<[UIPlanEntry]>;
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
    canSwitchPlan = undefined,
    canActivatePlan = undefined,
    className = "",
    unstyled = false,
    classes = undefined,
    onCycleChange,
    onCheckout,
    onSwitchPlan,
    onUpdateUnits,
    onContactSales,
    onCancelSubscription,
    labels = defaultBillingLabels,
    formatCurrency = undefined,
    item = undefined,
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

  const primaryPlans = $derived(plans.filter((plan) => !isTrialPlan(plan)));
  const trialPlans = $derived(plans.filter(isTrialPlan));
  const availableCycles = $derived(toUniqueCycles(primaryPlans));
  const effectiveCycle = $derived(selectedCycle ?? availableCycles[0]);
  const showToggle = $derived(showCycleToggle && availableCycles.length > 1);
  const gridClass = $derived(
    unstyled
      ? ""
      : pricingSectionGridClasses(columns, pricingSectionLayout(plans, showUnitPicker)),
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

  <!-- Each grid lines up its own cards, so each measures its own trial row. -->
  {#snippet card(plan: UIPlanEntry)}
    {#snippet parts()}
      {@render item?.(plan)}
    {/snippet}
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
      reserveTrialCaption={reservesTrialCaption(plans, plan)}
      {subscribedUnits}
      {isGroupSubscribed}
      {disableCheckout}
      {disableSwitch}
      {disableUnits}
      {canSwitchPlan}
      {canActivatePlan}
      {onCheckout}
      {onSwitchPlan}
      {onUpdateUnits}
      {onContactSales}
      {onCancelSubscription}
      {labels}
      {formatCurrency}
      {unstyled}
      {classes}
      children={item ? parts : undefined}
    />
  {/snippet}

  <div class={gridClass}>
    {#each primaryPlans as plan (plan.planId)}
      {@render card(plan)}
    {/each}
  </div>

  {#if trialPlans.length > 0}
    <div class={unstyled ? "" : pricingSectionTrialGridClasses}>
      {#each trialPlans as plan (plan.planId)}
        {@render card(plan)}
      {/each}
    </div>
  {/if}
</section>
