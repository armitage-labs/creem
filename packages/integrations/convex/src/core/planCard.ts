/**
 * The state of one plan card, shared by the React and Svelte cards.
 *
 * Every part of a card (badge, price, call to action, trial caption) reads the
 * same resolved state, so the default card and a card composed from its parts
 * show the same thing for the same plan.
 */
import type { BillingCurrencyFormatInput, BillingLabels } from "./i18n.js";
import type { ConnectedProduct } from "./model.js";
import type {
  RecurringCycle,
  ScheduledSubscriptionUpdate,
  UIPlanEntry,
} from "./types.js";
import {
  formatPriceWithInterval,
  formatUnitPriceBreakdown,
  resolveProductIdForPlan,
  splitPriceLabel,
} from "./display.js";
import { resolvePlanTarget, type PlanTarget } from "./planTarget.js";

export type PlanCardInput = {
  plan: UIPlanEntry;
  selectedCycle?: RecurringCycle;
  activePlanId?: string | null;
  subscriptionProductId?: string | null;
  subscriptionStatus?: string | null;
  subscriptionTrialEnd?: string | null;
  scheduledUpdate?: ScheduledSubscriptionUpdate | null;
  scheduledEffectiveDate?: string | null;
  products: ConnectedProduct[];
  /** The card shows quantity controls for a unit-based plan. */
  showUnitPicker: boolean;
  /** A sibling card offers a trial, so this one keeps the caption row too. */
  reserveTrialCaption: boolean;
  subscribedUnits?: number | null;
  isGroupSubscribed: boolean;
  /**
   * The subscription can be switched (`subscriptions.update` and the
   * permission), so a switch card offers its switch, and an app-owned plan its
   * switch while the customer has a subscription. Without it they offer none.
   */
  canSwitchPlan: boolean;
  /**
   * An app-owned plan can be activated (`plans.activate` and the permission),
   * so it offers its activation while the customer has no subscription.
   */
  canActivatePlan: boolean;
  /** An enterprise plan without a contact URL offers a contact button. */
  canContactSales: boolean;
  labels: BillingLabels;
  formatCurrency?: (input: BillingCurrencyFormatInput) => string;
  /** Clock for the trial countdown. Defaults to `Date.now()`. */
  now?: number;
};

/** The badge a card shows, or `null` for none. */
export type PlanCardBadge = {
  kind: "current" | "trial" | "scheduled" | "recommended";
  /** `faded` for the plan the customer has, `filled` for the others. */
  tone: "faded" | "filled";
  label: string;
};

/** The card's price, split so its amount and interval can be styled apart. */
export type PlanCardPrice = {
  /** The amount, or a label such as "Free" or "Custom". */
  main: string;
  /** The interval, such as `/mo`. */
  suffix: string | null;
  /** Text after the interval. */
  tail: string | null;
};

/** What the card's call to action does in its current state. */
export type PlanCardAction =
  /** The customer has this plan: cancel and unit changes take over. */
  | { kind: "none" }
  /** A pending change switches to this plan at the period end. */
  | { kind: "scheduled"; label: string }
  /** Switch the subscription to this plan or to this plan's other cycle. */
  | { kind: "switch"; productId: string; label: string }
  /** Activate an app-owned plan, or switch the subscription to one. */
  | {
      kind: "app-plan";
      appPlanId: string;
      mode: "activate" | "switch";
      label: string;
    }
  /** Contact sales for an enterprise plan. */
  | { kind: "contact"; href?: string; label: string }
  /** Start a checkout. */
  | { kind: "checkout"; productId: string; label: string }
  /** A paid plan without a Creem product for this cycle. */
  | { kind: "unconfigured"; label: string };

/**
 * The visible label of a card's call to action, and its accessible name when
 * that differs. The card's own label is named "<label>, <plan title>", so a
 * screen reader moving between the cards' buttons hears which plan each one is
 * for, and the name starts with the visible label (WCAG 2.5.3). A label the
 * app passes (`checkoutLabel`, `switchLabel`) is the whole name, as the app
 * wrote it, so it also sets other wording; `null`, as from a JavaScript app or
 * a CMS field, counts as none.
 */
export const resolveCtaLabel = ({
  action,
  plan,
  checkoutLabel,
  switchLabel,
}: {
  action: PlanCardAction | null;
  plan: UIPlanEntry;
  checkoutLabel?: string | null;
  switchLabel?: string | null;
}): { label: string; name: string | undefined } => {
  if (!action || action.kind === "none") return { label: "", name: undefined };
  const appLabel =
    action.kind === "switch" ||
    (action.kind === "app-plan" && action.mode === "switch")
      ? switchLabel
      : action.kind === "checkout" || action.kind === "app-plan"
        ? checkoutLabel
        : undefined;
  if (appLabel != null) return { label: appLabel, name: undefined };
  // Not a control, so it takes no name of its own.
  if (action.kind === "unconfigured") {
    return { label: action.label, name: undefined };
  }
  return {
    label: action.label,
    name: `${action.label}, ${plan.title ?? plan.planId}`,
  };
};

/**
 * The card frame's state attributes, the supported hooks for styling a card
 * by state: `data-recommended` on a recommended plan, `data-current` on the
 * plan the customer has, `data-trial` while that plan is in its trial (a
 * trialing subscription or an active app-owned trial plan) and
 * `data-scheduled` on the target of a pending switch. Each is present (with an
 * empty value) or absent, and they combine.
 */
export const planCardStateAttributes = (
  plan: UIPlanEntry,
  card: PlanCardState,
): Record<
  "data-recommended" | "data-current" | "data-trial" | "data-scheduled",
  "" | undefined
> => {
  const flag = (on: boolean) => (on ? "" : undefined);
  return {
    "data-recommended": flag(plan.recommended === true),
    "data-current": flag(card.isActiveProduct || card.isActiveAppPlan),
    // A subscription in its trial, or an active app-owned trial plan.
    "data-trial": flag(
      card.badge?.kind === "trial" ||
        (card.isActiveAppPlan && plan.category === "trial"),
    ),
    "data-scheduled": flag(card.isScheduledTarget),
  };
};

export type PlanCardState = {
  productId: string | undefined;
  planTarget: PlanTarget;
  isUnitPlan: boolean;
  /** The customer is subscribed to exactly this product (plan and cycle). */
  isActiveProduct: boolean;
  /** The app-owned plan the customer has. */
  isActiveAppPlan: boolean;
  /** Another plan, or another cycle of this one, replaces the current subscription. */
  isSwitchPlan: boolean;
  isScheduledTarget: boolean;
  badge: PlanCardBadge | null;
  price: PlanCardPrice | null;
  /** The price as one string, for an app that renders it its own way. */
  priceLabel: string | null;
  /** The unit price calculation under the price, such as `$10/mo × 3 units`. */
  priceCaption: string | null;
  action: PlanCardAction | null;
  /** Quantity controls for a new checkout. */
  showUnitCheckoutControls: boolean;
  /** The change-units flow of the active unit-based plan. */
  showUnitChange: boolean;
  /** Keep the action row as tall as a sibling's unit controls. */
  reserveUnitActionHeight: boolean;
  /** The trial offer under the call to action, such as "14 days free". */
  trialCaption: string | null;
  /** Keep an empty caption row so the cards of a grid stay aligned. */
  reserveTrialCaption: boolean;
};

const DAY_MS = 1000 * 60 * 60 * 24;

export const resolvePlanCard = (input: PlanCardInput): PlanCardState => {
  const { plan, labels } = input;
  const isUnitPlan = plan.pricingModel === "unit";
  const productId = resolveProductIdForPlan(plan, input.selectedCycle);
  const planTarget = resolvePlanTarget(plan, productId);

  const isActiveProduct =
    input.subscriptionProductId != null &&
    productId != null &&
    productId === input.subscriptionProductId;
  const isTrialing = isActiveProduct && input.subscriptionStatus === "trialing";
  // Same plan, other billing cycle: offer to switch the interval.
  const isActivePlanOtherCycle =
    !isActiveProduct && input.activePlanId === plan.planId && productId != null;
  const isActiveAppPlan =
    !isActiveProduct &&
    planTarget.kind === "app-plan" &&
    input.activePlanId === plan.planId;
  // Another plan of the same root while the customer has a subscription.
  const isSiblingPlan =
    !isActiveProduct &&
    !isActivePlanOtherCycle &&
    input.isGroupSubscribed &&
    planTarget.kind === "creem-product";
  const isAppPlanSwitch =
    !isActiveAppPlan &&
    planTarget.kind === "app-plan" &&
    input.isGroupSubscribed;
  const isAppPlanActivation =
    !isActiveAppPlan &&
    planTarget.kind === "app-plan" &&
    !input.isGroupSubscribed;
  const scheduled = input.scheduledUpdate;
  const isScheduledTarget =
    scheduled?.status === "pending" &&
    ((scheduled.targetProductId != null &&
      productId != null &&
      scheduled.targetProductId === productId) ||
      (scheduled.targetPlanId != null &&
        scheduled.targetPlanId === plan.planId));

  const inheritsUnits =
    isUnitPlan && (isActiveProduct || isSiblingPlan || isActivePlanOtherCycle);
  const unitPriceBreakdown =
    inheritsUnits && input.subscribedUnits != null
      ? formatUnitPriceBreakdown(
          productId,
          input.products,
          input.subscribedUnits,
          labels,
          input.formatCurrency,
        )
      : null;
  const priceLabel =
    plan.category === "free"
      ? labels.subscription.free
      : plan.category === "trial"
        ? labels.subscription.freeTrial
        : planTarget.kind === "app-plan" || plan.category === "enterprise"
          ? labels.subscription.custom
          : (unitPriceBreakdown?.total ??
            formatPriceWithInterval(
              productId,
              input.products,
              labels,
              input.formatCurrency,
            ));
  const isLabelPrice =
    plan.category === "free" ||
    plan.category === "trial" ||
    planTarget.kind === "app-plan" ||
    plan.category === "enterprise";
  const split = isLabelPrice ? null : splitPriceLabel(priceLabel);
  const price: PlanCardPrice | null = isLabelPrice
    ? { main: priceLabel ?? "", suffix: null, tail: null }
    : split
      ? { main: split.main, suffix: split.suffix, tail: split.tail || null }
      : null;

  // A catalog-declared Creem trial is offered only before the subscription
  // exists. Once it does, the live countdown from `trialEnd` takes over.
  const offersCatalogTrial =
    !isActiveProduct &&
    !isActivePlanOtherCycle &&
    !isSiblingPlan &&
    !input.isGroupSubscribed &&
    plan.billingType !== "onetime" &&
    (plan.trialDays ?? 0) > 0;

  let badge: PlanCardBadge | null = null;
  if (isActiveProduct || isActiveAppPlan) {
    if (isTrialing) {
      const end = input.subscriptionTrialEnd
        ? new Date(input.subscriptionTrialEnd).getTime()
        : null;
      const daysLeft =
        end == null
          ? null
          : Math.max(0, Math.ceil((end - (input.now ?? Date.now())) / DAY_MS));
      badge = {
        kind: "trial",
        tone: "faded",
        label:
          daysLeft == null
            ? labels.subscription.freeTrial
            : `${labels.subscription.freeTrial}\u2002·\u2002${labels.subscription.trialDaysLeft(daysLeft)}`,
      };
    } else {
      badge = {
        kind: "current",
        tone: "faded",
        label: labels.subscription.currentPlan,
      };
    }
  } else if (isScheduledTarget) {
    badge = {
      kind: "scheduled",
      tone: "filled",
      label: labels.subscription.scheduledPlan,
    };
  } else if (plan.recommended) {
    badge = {
      kind: "recommended",
      tone: "filled",
      label: labels.subscription.recommended,
    };
  }

  const checkoutLabel = isActivePlanOtherCycle
    ? labels.subscription.switchInterval
    : isSiblingPlan || isAppPlanSwitch
      ? labels.subscription.switchPlan
      : isAppPlanActivation
        ? plan.category === "trial"
          ? labels.subscription.startTrial
          : labels.subscription.getStarted
        : plan.billingType === "onetime"
          ? labels.subscription.buyNow
          : offersCatalogTrial
            ? labels.subscription.startFreeTrial
            : labels.subscription.subscribe;

  let action: PlanCardAction | null = null;
  if (isActiveProduct || isActiveAppPlan) {
    action = { kind: "none" };
  } else if (isScheduledTarget) {
    action = {
      kind: "scheduled",
      label: input.scheduledEffectiveDate
        ? labels.subscription.scheduledPlanWithDate(
            input.scheduledEffectiveDate,
          )
        : labels.subscription.scheduledPlan,
    };
  } else if (isSiblingPlan || isActivePlanOtherCycle) {
    // A switch replaces the subscription: without a switch handler the card
    // offers nothing, never a second checkout.
    action =
      productId && input.canSwitchPlan
        ? { kind: "switch", productId, label: checkoutLabel }
        : null;
  } else if (planTarget.kind === "app-plan") {
    // The app owns the plan: it is activated or switched to, never checked
    // out, so without the API function for that the card offers nothing.
    const mode = input.isGroupSubscribed ? "switch" : "activate";
    const allowed =
      mode === "switch" ? input.canSwitchPlan : input.canActivatePlan;
    action = allowed
      ? {
          kind: "app-plan",
          appPlanId: planTarget.appPlanId,
          mode,
          label: checkoutLabel,
        }
      : null;
  } else if (plan.category === "enterprise") {
    action =
      plan.contactUrl || input.canContactSales
        ? {
            kind: "contact",
            ...(plan.contactUrl ? { href: plan.contactUrl } : {}),
            label: labels.subscription.contactSales,
          }
        : null;
  } else if (productId) {
    action = { kind: "checkout", productId, label: checkoutLabel };
  } else if (plan.category !== "free" && plan.category !== "trial") {
    action = {
      kind: "unconfigured",
      label: labels.subscription.configureCheckout,
    };
  }

  return {
    productId,
    planTarget,
    isUnitPlan,
    isActiveProduct,
    isActiveAppPlan,
    isSwitchPlan: isSiblingPlan || isActivePlanOtherCycle,
    isScheduledTarget,
    badge,
    price,
    priceLabel,
    priceCaption: unitPriceBreakdown?.calculation ?? null,
    action,
    showUnitCheckoutControls:
      isUnitPlan &&
      input.showUnitPicker &&
      !isActiveProduct &&
      !isSiblingPlan &&
      !isScheduledTarget,
    showUnitChange: isActiveProduct && isUnitPlan && input.showUnitPicker,
    reserveUnitActionHeight:
      isUnitPlan &&
      input.showUnitPicker &&
      (isActiveProduct || isSiblingPlan || isActivePlanOtherCycle),
    trialCaption: offersCatalogTrial
      ? labels.subscription.trialDaysFree(plan.trialDays ?? 0)
      : null,
    reserveTrialCaption: input.reserveTrialCaption,
  };
};
