<!--
  @component
  A single plan card: the card frame around the `Subscription.Item*` parts.

  Without children it renders the default parts: header (title and badge),
  price, unit price breakdown, actions (unit picker, call to action, cancel,
  trial caption) and description. With children it renders those instead, in
  the same frame and with the same state, so a composed card is the default
  card with its parts reordered, left out or joined by markup of your own.

  `Subscription.Item` and `PricingSection` render it. It takes plain props and
  calls nothing itself.
-->
<script lang="ts">
  import { setContext, type Snippet } from "svelte";
  import type {
    UIPlanEntry,
    RecurringCycle,
    ScheduledSubscriptionUpdate,
  } from "../../core/types.js";
  import {
    defaultBillingLabels,
    type BillingCurrencyFormatInput,
    type BillingLabels,
  } from "../../core/i18n.js";
  import type { ConnectedProduct } from "../widgets/types.js";
  import {
    planCardStateAttributes,
    resolvePlanCard,
  } from "../../core/planCard.js";
  import {
    partClass,
    planCardClasses,
    type PlanCardPartClasses,
  } from "../../core/planCardClasses.js";
  import {
    SUBSCRIPTION_ITEM_CONTEXT_KEY,
    type SubscriptionItemContextValue,
  } from "../widgets/subscriptionItemContext.js";
  import DefaultParts from "../widgets/SubscriptionItemDefault.svelte";

  interface Props {
    plan: UIPlanEntry;
    selectedCycle?: RecurringCycle;
    activePlanId?: string | null;
    subscriptionProductId?: string | null;
    subscriptionStatus?: string | null;
    subscriptionTrialEnd?: string | null;
    scheduledUpdate?: ScheduledSubscriptionUpdate | null;
    scheduledEffectiveDate?: string | null;
    products?: ConnectedProduct[];
    units?: number;
    /**
     * Show quantity controls on a unit-based plan, for the default parts and
     * a composed `Subscription.ItemUnitPicker` alike.
     */
    showUnitPicker?: boolean;
    /**
     * Reserve the trial caption line even when this plan has no trial, so every
     * card in a grid keeps the same rows below the CTA. Set by the parent, which
     * is the only place that knows whether a sibling plan offers a trial.
     */
    reserveTrialCaption?: boolean;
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
    /** Class of the card frame. It wins over the defaults. */
    className?: string;
    /** Render the frame and every part with only the classes you pass. */
    unstyled?: boolean;
    /**
     * Classes for the card's parts, keyed by part. A part's own class prop
     * replaces its entry.
     */
    classes?: PlanCardPartClasses;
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
    /** The card's parts, replacing the default ones. */
    children?: Snippet;
  }

  let {
    plan,
    selectedCycle = undefined,
    activePlanId = undefined,
    subscriptionProductId = null,
    subscriptionStatus = null,
    subscriptionTrialEnd = null,
    scheduledUpdate = null,
    scheduledEffectiveDate = null,
    products = [],
    units = undefined,
    showUnitPicker = false,
    reserveTrialCaption = false,
    subscribedUnits = null,
    isGroupSubscribed = false,
    disableCheckout = false,
    disableSwitch = false,
    disableUnits = false,
    canSwitchPlan = undefined,
    canActivatePlan = undefined,
    className = undefined,
    unstyled = false,
    classes = {},
    onCheckout,
    onSwitchPlan,
    onUpdateUnits,
    onContactSales,
    onCancelSubscription,
    labels = defaultBillingLabels,
    formatCurrency = undefined,
    children,
  }: Props = $props();

  // The quantity a part chose (`setCheckoutUnits`), until the root's `units`
  // change. Without one, the root's `units` apply.
  let chosenUnits = $derived.by((): number | undefined => {
    void units;
    return undefined;
  });
  const checkoutUnits = $derived(chosenUnits ?? units ?? 1);
  let editingUnits = $state(false);
  $effect(() => {
    void subscribedUnits;
    void units;
    editingUnits = false;
  });

  const card = $derived(
    resolvePlanCard({
      plan,
      selectedCycle,
      activePlanId,
      subscriptionProductId,
      subscriptionStatus,
      subscriptionTrialEnd,
      scheduledUpdate,
      scheduledEffectiveDate,
      products,
      showUnitPicker,
      reserveTrialCaption,
      subscribedUnits,
      isGroupSubscribed,
      canSwitchPlan: onSwitchPlan != null && (canSwitchPlan ?? true),
      canActivatePlan: onSwitchPlan != null && (canActivatePlan ?? true),
      canContactSales: onContactSales != null,
      labels,
      formatCurrency,
    }),
  );
  const effectiveUnits = $derived(
    // The checkout buys the quantity the card shows: the picker's, one a part
    // chose, or the root's `units`.
    card.isUnitPlan
      ? showUnitPicker
        ? checkoutUnits
        : (chosenUnits ?? units)
      : undefined,
  );

  const checkout = (productId: string) =>
    onCheckout?.({ plan, productId, units: effectiveUnits });
  const switchTo = (productId: string) =>
    onSwitchPlan?.({
      plan,
      productId,
      units: card.isUnitPlan ? (subscribedUnits ?? effectiveUnits) : effectiveUnits,
    });
  const activate = (appPlanId: string) => onSwitchPlan?.({ plan, appPlanId });

  const runAction = $derived.by(() => {
    const action = card.action;
    switch (action?.kind) {
      // Each action runs only through its own handler, and only while its
      // permission allows it, so no part, a custom one included, can run it
      // otherwise.
      case "switch":
        return onSwitchPlan && !disableSwitch
          ? () => switchTo(action.productId)
          : undefined;
      case "checkout":
        return onCheckout && !disableCheckout
          ? () => checkout(action.productId)
          : undefined;
      case "app-plan":
        return onSwitchPlan && !disableSwitch
          ? () => activate(action.appPlanId)
          : undefined;
      case "contact":
        return action.href || !onContactSales
          ? undefined
          : () => onContactSales({ plan });
      default:
        return undefined;
    }
  });

  const itemContext: SubscriptionItemContextValue = {
    get plan() {
      return plan;
    },
    get card() {
      return card;
    },
    get isActive() {
      return card.isActiveProduct || card.isActiveAppPlan;
    },
    get isSwitchPlan() {
      return card.isSwitchPlan;
    },
    get isScheduledTarget() {
      return card.isScheduledTarget;
    },
    get scheduledEffectiveDate() {
      return scheduledEffectiveDate;
    },
    get isRecommended() {
      return plan.recommended === true;
    },
    get selectedCycle() {
      return selectedCycle ?? "every-month";
    },
    get currentProductId() {
      return card.productId;
    },
    get price() {
      return card.priceLabel;
    },
    get priceCaption() {
      return card.priceCaption;
    },
    get checkoutUnits() {
      return checkoutUnits;
    },
    get subscribedUnits() {
      return subscribedUnits;
    },
    get disableUnits() {
      return disableUnits;
    },
    get disableCheckout() {
      return disableCheckout;
    },
    get disableSwitch() {
      return disableSwitch;
    },
    get unstyled() {
      return unstyled;
    },
    get classes() {
      return classes;
    },
    get labels() {
      return labels;
    },
    setCheckoutUnits(next) {
      if (next > 0) chosenUnits = next;
    },
    get editingUnits() {
      return editingUnits;
    },
    setEditingUnits(next) {
      editingUnits = next;
    },
    get runAction() {
      return runAction;
    },
    // The permission flags gate here too, so a part of your own never offers
    // an action the default card would disable.
    get onCheckout() {
      const action = card.action;
      return action?.kind === "checkout" && onCheckout && !disableCheckout
        ? () => checkout(action.productId)
        : undefined;
    },
    get onSwitch() {
      const action = card.action;
      if (disableSwitch || !onSwitchPlan) return undefined;
      if (action?.kind === "switch") return () => switchTo(action.productId);
      if (action?.kind === "app-plan") return () => activate(action.appPlanId);
      return undefined;
    },
    get onUpdateUnits() {
      return onUpdateUnits
        ? (next: number) => onUpdateUnits({ units: next })
        : undefined;
    },
    get onCancelSubscription() {
      return card.isActiveProduct ? onCancelSubscription : undefined;
    },
  };

  setContext(SUBSCRIPTION_ITEM_CONTEXT_KEY, itemContext);

  const frameClass = $derived(
    partClass(
      unstyled,
      plan.recommended
        ? `${planCardClasses.frame} ${planCardClasses.frameRecommended}`
        : planCardClasses.frame,
      className ?? classes.card,
    ),
  );
</script>

<section class={frameClass} {...planCardStateAttributes(plan, card)}>
  {#if children}
    {@render children()}
  {:else}
    <DefaultParts />
  {/if}
</section>
