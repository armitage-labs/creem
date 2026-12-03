import type { PricingSectionLayout } from "../../core/gridColumns.js";
import type { PlanCardPartClasses } from "../../core/planCardClasses.js";
import { createContext } from "react";
import type { BillingGate } from "../../core/billingGate.js";
import type {
  RecurringCycle,
  ScheduledSubscriptionUpdate,
  SupportedRecurringCycle,
  UIPlanEntry,
} from "../../core/types.js";
import type {
  BillingCurrencyFormatInput,
  BillingDateFormatInput,
  BillingLabels,
} from "../../core/i18n.js";
import type {
  ConnectedProduct,
  SubscriptionPlanRegistration,
} from "./types.js";

export type SubscriptionContextValue = {
  /**
   * The root's billing gate: a part that sends its own billing call inside the
   * root (`Product.Root`) sends it through this.
   */
  billingGate: BillingGate;
  /**
   * The root names an entity, so it only starts checkouts for it: billing
   * widgets for the default entity render nothing inside it.
   */
  purchaseOnly: boolean;
  registerPlan: (plan: SubscriptionPlanRegistration) => () => void;
  getPlan: (planId: string) => UIPlanEntry | undefined;
  isPlanVisible: (planId: string) => boolean;
  selectedCycle?: RecurringCycle;
  activePlanId: string | null;
  products: ConnectedProduct[];
  subscriptionProductId: string | null;
  subscriptionStatus: string | null;
  subscriptionTrialEnd: string | null;
  scheduledUpdate: ScheduledSubscriptionUpdate | null;
  scheduledEffectiveDate: string | null;
  subscribedUnits: number | null;
  units?: number;
  showUnitPicker: boolean;
  /**
   * True when a visible plan of the same grid (trial plans, or the others)
   * offers a Creem-managed trial, so the card reserves the caption row under
   * its CTA and the grid's rows stay aligned.
   */
  reserveTrialCaption: (plan: UIPlanEntry) => boolean;
  /** What the default section's `"auto"` columns depend on. */
  sectionLayout: PricingSectionLayout;
  isGroupSubscribed: boolean;
  disableCheckout: boolean;
  disableSwitch: boolean;
  disableUnits: boolean;
  unstyled: boolean;
  /** The API can switch the subscription (`subscriptions.update`). */
  canSwitchPlan: boolean;
  /** The API can activate an app-owned plan (`plans.activate`). */
  canActivatePlan: boolean;
  /** Classes the root sets on every card's parts. */
  classes: PlanCardPartClasses;
  /** Preferred pricing column count resolved by the root. */
  columns: "auto" | 1 | 2 | 3 | 4;
  labels: BillingLabels;
  cycleBadges?: Partial<Record<SupportedRecurringCycle, string>>;
  formatCurrency: (input: BillingCurrencyFormatInput) => string;
  formatDate: (input: BillingDateFormatInput) => string;
  checkout: (payload: {
    plan: UIPlanEntry;
    productId: string;
    units?: number;
  }) => Promise<void> | void;
  switchPlan?: (payload: {
    plan: UIPlanEntry;
    productId?: string;
    appPlanId?: string;
    units?: number;
  }) => Promise<void> | void;
  updateUnits?: (payload: { units: number }) => Promise<void> | void;
  cancelSubscription?: () => void;
  groupItems: Array<{ value: string; label: string }>;
  activeGroupId: string | null;
  setGroup: (group: string) => void;
  availableCycles: RecurringCycle[];
  setCycle: (cycle: RecurringCycle) => void;
};

export const SubscriptionContext = createContext<
  SubscriptionContextValue | undefined
>(undefined);
