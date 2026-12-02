import { useRef, useState, type ReactNode } from "react";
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
import type { SubscriptionItemContextValue } from "../../core/subscriptionItem.js";
import { SubscriptionItemContext } from "../widgets/subscriptionItemContext.js";
import { SubscriptionItemDefault } from "../widgets/SubscriptionItemSlots.js";

export type PricingCardProps = {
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
   * Classes for the card's parts, keyed by part. A part's own className
   * replaces its entry.
   */
  classNames?: PlanCardPartClasses;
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
  children?: ReactNode;
};

/**
 * A single plan card: the card frame around the `Subscription.Item*` parts.
 *
 * Without children it renders the default parts: header (title and badge),
 * price, unit price breakdown, actions (unit picker, call to action, cancel,
 * trial caption) and description. With children it renders those instead, in
 * the same frame and with the same state, so a composed card is the default
 * card with its parts reordered, left out or joined by markup of your own.
 *
 * `Subscription.Item` and `PricingSection` render it. It takes plain props and
 * calls nothing itself.
 */
export const PricingCard = ({
  plan,
  selectedCycle,
  activePlanId,
  subscriptionProductId,
  subscriptionStatus,
  subscriptionTrialEnd,
  scheduledUpdate,
  scheduledEffectiveDate,
  products = [],
  units,
  showUnitPicker = false,
  reserveTrialCaption = false,
  subscribedUnits,
  isGroupSubscribed = false,
  disableCheckout = false,
  disableSwitch = false,
  disableUnits = false,
  canSwitchPlan,
  canActivatePlan,
  className,
  unstyled = false,
  classNames = {},
  onCheckout,
  onSwitchPlan,
  onUpdateUnits,
  onContactSales,
  onCancelSubscription,
  labels = defaultBillingLabels,
  formatCurrency,
  children,
}: PricingCardProps) => {
  // The quantity a part chose (`setCheckoutUnits`), until the root's `units`
  // change. Without one, the root's `units` apply.
  const [chosenUnits, setChosenUnits] = useState<number | undefined>();
  // Counts the changes of the root's `units`, so a choice made before one
  // never counts after it, even when `units` comes back to the same value.
  const [unitsChange, setUnitsChange] = useState(0);
  // The same choice for a handler that sets a quantity and checks out in one
  // click, before the state above re-renders. It counts only until the next
  // change of `units`.
  const chosenUnitsRef = useRef<{ unitsChange: number; value: number }>(null);
  const checkoutUnits = chosenUnits ?? units ?? 1;
  const [editingUnits, setEditingUnits] = useState(false);
  const [prevUnits, setPrevUnits] = useState(units);
  const [prevSubscribedUnits, setPrevSubscribedUnits] =
    useState(subscribedUnits);
  if (units !== prevUnits) {
    setPrevUnits(units);
    setChosenUnits(undefined);
    setUnitsChange((count) => count + 1);
  }
  if (subscribedUnits !== prevSubscribedUnits || units !== prevUnits) {
    setPrevSubscribedUnits(subscribedUnits);
    setEditingUnits(false);
  }

  const card = resolvePlanCard({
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
  });
  // The checkout buys the quantity the card shows: the picker's, one a part
  // chose, or the root's `units`.
  const effectiveUnits = () => {
    if (!card.isUnitPlan) return undefined;
    const chosen = chosenUnitsRef.current;
    const chosenNow =
      chosen && chosen.unitsChange === unitsChange ? chosen.value : undefined;
    return showUnitPicker ? (chosenNow ?? units ?? 1) : (chosenNow ?? units);
  };

  const checkout = (productId: string) =>
    onCheckout?.({ plan, productId, units: effectiveUnits() });
  const switchTo = (productId: string) =>
    onSwitchPlan?.({
      plan,
      productId,
      units: card.isUnitPlan
        ? (subscribedUnits ?? effectiveUnits())
        : effectiveUnits(),
    });
  const activate = (appPlanId: string) => onSwitchPlan?.({ plan, appPlanId });

  const action = card.action;
  // Each action runs only through its own handler, and only while its
  // permission allows it, so no part, a custom one included, can run it
  // otherwise.
  const runAction =
    action?.kind === "switch"
      ? onSwitchPlan && !disableSwitch
        ? () => switchTo(action.productId)
        : undefined
      : action?.kind === "checkout"
        ? onCheckout && !disableCheckout
          ? () => checkout(action.productId)
          : undefined
        : action?.kind === "app-plan"
          ? onSwitchPlan && !disableSwitch
            ? () => activate(action.appPlanId)
            : undefined
          : action?.kind === "contact" && !action.href && onContactSales
            ? () => onContactSales({ plan })
            : undefined;

  const itemContext: SubscriptionItemContextValue = {
    plan,
    card,
    isActive: card.isActiveProduct || card.isActiveAppPlan,
    isSwitchPlan: card.isSwitchPlan,
    isScheduledTarget: card.isScheduledTarget,
    scheduledEffectiveDate: scheduledEffectiveDate ?? null,
    isRecommended: plan.recommended === true,
    selectedCycle: selectedCycle ?? "every-month",
    currentProductId: card.productId,
    price: card.priceLabel,
    priceCaption: card.priceCaption,
    checkoutUnits,
    subscribedUnits: subscribedUnits ?? null,
    disableUnits,
    disableCheckout,
    disableSwitch,
    unstyled,
    classes: classNames,
    labels,
    setCheckoutUnits: (next) => {
      if (next > 0) {
        chosenUnitsRef.current = { unitsChange, value: next };
        setChosenUnits(next);
      }
    },
    editingUnits,
    setEditingUnits,
    runAction,
    // The permission flags gate here too, so a part of your own never offers
    // an action the default card would disable.
    onCheckout:
      action?.kind === "checkout" && onCheckout && !disableCheckout
        ? () => checkout(action.productId)
        : undefined,
    onSwitch:
      disableSwitch || !onSwitchPlan
        ? undefined
        : action?.kind === "switch"
          ? () => switchTo(action.productId)
          : action?.kind === "app-plan"
            ? () => activate(action.appPlanId)
            : undefined,
    onUpdateUnits: onUpdateUnits
      ? (next: number) => onUpdateUnits({ units: next })
      : undefined,
    onCancelSubscription: card.isActiveProduct
      ? onCancelSubscription
      : undefined,
  };

  return (
    <SubscriptionItemContext.Provider value={itemContext}>
      <section
        className={partClass(
          unstyled,
          plan.recommended
            ? `${planCardClasses.frame} ${planCardClasses.frameRecommended}`
            : planCardClasses.frame,
          className ?? classNames.card,
        )}
        {...planCardStateAttributes(plan, card)}
      >
        {/* Only missing children mean the default parts: `null` is an empty
            card, as an empty snippet is in Svelte. */}
        {children === undefined ? <SubscriptionItemDefault /> : children}
      </section>
    </SubscriptionItemContext.Provider>
  );
};
