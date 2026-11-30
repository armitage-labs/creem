import { SubscriptionItem } from "./SubscriptionItem.js";
import { SubscriptionRoot } from "./SubscriptionRoot.js";
import { SubscriptionGrid } from "./SubscriptionGrid.js";
import { SubscriptionGroup } from "./SubscriptionGroup.js";
import { SubscriptionGroupSelector } from "./SubscriptionGroupSelector.js";
import { SubscriptionIntervalSelector } from "./SubscriptionIntervalSelector.js";
import {
  SubscriptionItemHeader,
  SubscriptionItemTitle,
  SubscriptionItemBadge,
  SubscriptionItemPrice,
  SubscriptionItemPriceCaption,
  SubscriptionItemActions,
  SubscriptionUnitPicker,
  SubscriptionItemCTA,
  SubscriptionCancel,
  SubscriptionItemTrialCaption,
  SubscriptionItemDescription,
} from "./SubscriptionItemSlots.js";
import { ProductItem } from "./ProductItem.js";
import { ProductRoot } from "./ProductRoot.js";
import { CreditsRoot } from "./CreditsRoot.js";
import {
  CreditsAmount,
  CreditsError,
  CreditsRefresh,
  CreditsStatus,
  CreditsTitle,
} from "./CreditsSlots.js";

export { BillingPortal } from "./BillingPortal.js";
import { BillingEmailRoot } from "./BillingEmail.js";
import {
  BillingEmailDescription,
  BillingEmailError,
  BillingEmailInput,
  BillingEmailLabel,
  BillingEmailRetry,
  BillingEmailSave,
  BillingEmailStatus,
  BillingEmailTitle,
} from "./BillingEmailParts.js";
export { BillingHistory } from "./BillingHistory.js";
export { useSubscriptionItem } from "./subscriptionItemContext.js";
export type { SubscriptionItemContextValue } from "./subscriptionItemContext.js";
export { useCredits } from "./creditsContext.js";
export { useBillingEmail } from "./billingEmailContext.js";
export type { BillingEmailContextValue } from "./billingEmailContext.js";

/**
 * Compound subscription namespace.
 *
 * A plain namespace object, not a callable component: `<Subscription.Root>` and
 * `<Subscription.Item>` do different things, so rendering a bare
 * `<Subscription>` is a type error rather than a silently empty card.
 */
export const Subscription = {
  /**
   * Owns billing state and actions for the plans registered inside it:
   * billing-cycle toggle, checkout, plan switching, cancellation, and units.
   *
   * Renders the default pricing cards when given no children.
   */
  Root: SubscriptionRoot,
  /**
   * One plan card, registered with `Subscription.Root`.
   *
   * Without children it renders the default card. With children it renders
   * them in the same card frame: list the `Subscription.Item*` parts to
   * reorder or leave some out, and add markup of your own between them.
   */
  Item: SubscriptionItem,
  /**
   * Layout wrapper for custom composed cards.
   *
   * Reads the root's `columns` prop, so a composed layout resolves its column
   * count the same way the default cards do.
   */
  Grid: SubscriptionGrid,
  /**
   * Renders its children only while the matching audience group is active.
   *
   * Pair with `groupSelector="external"`.
   */
  Group: SubscriptionGroup,
  /**
   * Audience group selector (for example Individual vs Teams) for
   * `groupSelector="external"` composition.
   */
  GroupSelector: SubscriptionGroupSelector,
  /**
   * Billing-cycle selector for `intervalSelector="external"` composition.
   *
   * Wired to the root's cycle state.
   */
  IntervalSelector: SubscriptionIntervalSelector,
  /** The card's top row, holding the title and the badge. */
  ItemHeader: SubscriptionItemHeader,
  /** Plan title, resolved from the catalog entry or the synced Creem product. */
  ItemTitle: SubscriptionItemTitle,
  /**
   * Current-plan (with a trial's days left), scheduled-plan or recommended
   * badge. Renders nothing for other plans.
   */
  ItemBadge: SubscriptionItemBadge,
  /**
   * Plan price for the selected cycle, split into amount (`mainClassName`),
   * interval (`suffixClassName`) and the text after it (`tailClassName`).
   */
  ItemPrice: SubscriptionItemPrice,
  /**
   * Unit price breakdown under the price of a unit-based plan the customer
   * has, such as `$10/mo × 3 units`.
   */
  ItemPriceCaption: SubscriptionItemPriceCaption,
  /**
   * The column holding the unit picker, call to action, cancel button and
   * trial caption. Keeps these rows as tall on every card of a grid.
   */
  ItemActions: SubscriptionItemActions,
  /**
   * Quantity control for unit-based plans: the checkout quantity on cards
   * that check out, the change-units flow on the card the customer has.
   */
  ItemUnitPicker: SubscriptionUnitPicker,
  /**
   * The plan's call to action: checkout, plan or interval switch, app-owned
   * plan activation, contact sales, or the scheduled plan. Renders nothing on
   * the card the customer has.
   */
  ItemCTA: SubscriptionItemCTA,
  /**
   * Cancel button of the card the customer has. Opens the root's confirmation
   * dialog, and renders nothing on other cards.
   */
  ItemCancel: SubscriptionCancel,
  /** The trial offer under the call to action, such as "14 days free". */
  ItemTrialCaption: SubscriptionItemTrialCaption,
  /** Plan description, rendered from Markdown. */
  ItemDescription: SubscriptionItemDescription,
  /** @deprecated Use `Subscription.ItemUnitPicker`, the same part. */
  UnitPicker: SubscriptionUnitPicker,
  /** @deprecated Use `Subscription.ItemCancel`, the same part. */
  Cancel: SubscriptionCancel,
} as const;

/** Compound one-time product namespace. */
export const Product = {
  /**
   * Owns ownership tracking, upgrade transitions, and checkout for the
   * one-time and repeating products registered inside it.
   */
  Root: ProductRoot,
  /**
   * Registers a one-time or repeating product inside `Product.Root`.
   */
  Item: ProductItem,
} as const;

/** Compound customer-credits namespace. */
export const Credits = {
  /**
   * Loads the customer's credit balance through the provider's
   * `credits.getBalance` action and exposes it to the slots inside it.
   */
  Root: CreditsRoot,
  /**
   * Heading for the credit balance card.
   */
  Title: CreditsTitle,
  /**
   * The numeric credit balance with its unit label.
   */
  Amount: CreditsAmount,
  /**
   * Icon button that re-reads the balance.
   *
   * Call it after an app action that spends credits.
   */
  Refresh: CreditsRefresh,
  /**
   * Renders the last credit API error, or nothing when there is none.
   */
  Error: CreditsError,
  /**
   * Loading or idle status text for the balance.
   */
  Status: CreditsStatus,
} as const;

/**
 * Billing email form and its parts.
 *
 * Unlike the other namespaces it is also a component: `<BillingEmail />` is
 * `<BillingEmail.Root />` with the default layout, so the common case needs no
 * composition.
 */
export const BillingEmail = Object.assign(BillingEmailRoot, {
  /**
   * Owns the form state, loads the current email, and provides it to the
   * parts. Renders the default layout when given no children.
   */
  Root: BillingEmailRoot,
  /** Heading; names the form. */
  Title: BillingEmailTitle,
  /** One-line explanation; describes the input. */
  Description: BillingEmailDescription,
  /** Optional visible label for the input. */
  Label: BillingEmailLabel,
  /** The email input. */
  Input: BillingEmailInput,
  /** Submit button, enabled for a valid, changed address. */
  Save: BillingEmailSave,
  /** Loading and saved messages. */
  Status: BillingEmailStatus,
  /** The current load or save error. */
  Error: BillingEmailError,
  /** Reload button after a failed load. */
  Retry: BillingEmailRetry,
});

export type {
  ConnectedBillingApi,
  ConnectedBillingModel,
  ConnectedTransaction,
  ConnectedTransactionList,
  ProductType,
  SubscriptionPlanType,
  Transition,
} from "./types.js";
