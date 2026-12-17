import type { BillingLabels } from "./i18n.js";
import type { PlanCardState } from "./planCard.js";
import type { PlanCardPartClasses } from "./planCardClasses.js";
import type { RecurringCycle, UIPlanEntry } from "./types.js";

/**
 * What a plan card gives the parts inside it (`Subscription.Item*`), in React
 * and Svelte alike. Read it to build a part of your own.
 */
export type SubscriptionItemContextValue = {
  plan: UIPlanEntry;
  /** The card's resolved state: badge, price, action, unit and trial rows. */
  card: PlanCardState;
  /** The customer has this plan. */
  isActive: boolean;
  /** Choosing this card switches the current subscription. */
  isSwitchPlan: boolean;
  /** A pending change switches to this plan at the period end. */
  isScheduledTarget: boolean;
  scheduledEffectiveDate: string | null;
  isRecommended: boolean;
  selectedCycle: RecurringCycle;
  currentProductId: string | undefined;
  /** The price as one string, such as `$30/mo`. */
  price: string | null;
  /** The unit price calculation, such as `$10/mo × 3 units`. */
  priceCaption: string | null;
  /** The quantity a new checkout buys. */
  checkoutUnits: number;
  subscribedUnits: number | null;
  disableUnits: boolean;
  /** Checkout is not permitted (`permissions.canCheckout === false`). */
  disableCheckout: boolean;
  /** Plan changes are not permitted (`permissions.canChangeSubscription === false`). */
  disableSwitch: boolean;
  /** The root is unstyled: parts render only the app's classes. */
  unstyled: boolean;
  /** Classes the root sets on every card's parts. A part's own class replaces its entry. */
  classes: PlanCardPartClasses;
  labels: BillingLabels;
  setCheckoutUnits: (units: number) => void;
  /** The active card's change-units flow is open. The cancel button waits meanwhile. */
  editingUnits: boolean;
  setEditingUnits: (editing: boolean) => void;
  /**
   * Runs the card's call to action (`card.action`) as the default card does.
   * Undefined when the action has nothing to run.
   */
  runAction?: () => Promise<void> | void;
  /** Starts a checkout for this plan; undefined when the card offers none. */
  onCheckout?: () => Promise<void> | void;
  /** Switches to this plan; undefined when the card offers no switch. */
  onSwitch?: () => Promise<void> | void;
  onUpdateUnits?: (units: number) => Promise<void> | void;
  onCancelSubscription?: () => void;
};
