import SubscriptionItemComponent from "./Subscription.svelte";
import SubscriptionRootComponent from "./SubscriptionRoot.svelte";
import SubscriptionGridComponent from "./SubscriptionGrid.svelte";
import SubscriptionGroupComponent from "./SubscriptionGroup.svelte";
import SubscriptionGroupSelectorComponent from "./SubscriptionGroupSelector.svelte";
import SubscriptionIntervalSelectorComponent from "./SubscriptionIntervalSelector.svelte";
import SubscriptionItemHeaderComponent from "./SubscriptionItemHeader.svelte";
import SubscriptionItemTitleComponent from "./SubscriptionItemTitle.svelte";
import SubscriptionItemPriceComponent from "./SubscriptionItemPrice.svelte";
import SubscriptionItemPriceCaptionComponent from "./SubscriptionItemPriceCaption.svelte";
import SubscriptionItemDescriptionComponent from "./SubscriptionItemDescription.svelte";
import SubscriptionItemCTAComponent from "./SubscriptionItemCTA.svelte";
import SubscriptionItemBadgeComponent from "./SubscriptionItemBadge.svelte";
import SubscriptionItemActionsComponent from "./SubscriptionItemActions.svelte";
import SubscriptionItemTrialCaptionComponent from "./SubscriptionItemTrialCaption.svelte";
import SubscriptionUnitPickerComponent from "./SubscriptionUnitPicker.svelte";
import SubscriptionCancelComponent from "./SubscriptionCancel.svelte";
import ProductItemComponent from "./Product.svelte";
import ProductRootComponent from "./ProductRoot.svelte";
import CreditsRootComponent from "./Credits.svelte";
import CreditsTitleComponent from "./CreditsTitle.svelte";
import CreditsAmountComponent from "./CreditsAmount.svelte";
import CreditsRefreshComponent from "./CreditsRefresh.svelte";
import CreditsErrorComponent from "./CreditsError.svelte";
import CreditsStatusComponent from "./CreditsStatus.svelte";

export { default as BillingPortal } from "./BillingPortal.svelte";
import BillingEmailRootComponent from "./BillingEmail.svelte";
import BillingEmailTitleComponent from "./BillingEmailTitle.svelte";
import BillingEmailDescriptionComponent from "./BillingEmailDescription.svelte";
import BillingEmailLabelComponent from "./BillingEmailLabel.svelte";
import BillingEmailInputComponent from "./BillingEmailInput.svelte";
import BillingEmailSaveComponent from "./BillingEmailSave.svelte";
import BillingEmailStatusComponent from "./BillingEmailStatus.svelte";
import BillingEmailErrorComponent from "./BillingEmailError.svelte";
import BillingEmailRetryComponent from "./BillingEmailRetry.svelte";
export { default as BillingHistory } from "./BillingHistory.svelte";
export { getSubscriptionItemContext } from "./subscriptionItemContext.js";
export type { SubscriptionItemContextValue } from "./subscriptionItemContext.js";
export { getCreditsContext } from "./creditsContext.js";
export { getBillingEmailContext } from "./billingEmailContext.js";
export type { BillingEmailContextValue } from "./billingEmailContext.js";

/**
 * Compound subscription namespace.
 *
 * A plain namespace object, not a callable component: `<Subscription.Root>` and
 * `<Subscription.Item>` do different things, so rendering a bare
 * `<Subscription>` is a type error rather than a silently empty card.
 */
export const Subscription: {
  /**
   * Owns billing state and actions for the plans registered inside it:
   * billing-cycle toggle, checkout, plan switching, cancellation, and units.
   *
   * Renders the default pricing cards when given no children.
   */
  Root: typeof SubscriptionRootComponent;
  /**
   * One plan card, registered with `Subscription.Root`.
   *
   * Without children it renders the default card. With children it renders
   * them in the same card frame: list the `Subscription.Item*` parts to
   * reorder or leave some out, and add markup of your own between them.
   */
  Item: typeof SubscriptionItemComponent;
  /**
   * Layout wrapper for custom composed cards.
   *
   * Reads the root's `columns` prop, so a composed layout resolves its column
   * count the same way the default cards do.
   */
  Grid: typeof SubscriptionGridComponent;
  /**
   * Renders its children only while the matching audience group is active.
   *
   * Pair with `groupSelector="external"`.
   */
  Group: typeof SubscriptionGroupComponent;
  /**
   * Audience group selector (for example Individual vs Teams) for
   * `groupSelector="external"` composition.
   */
  GroupSelector: typeof SubscriptionGroupSelectorComponent;
  /**
   * Billing-cycle selector for `intervalSelector="external"` composition.
   *
   * Wired to the root's cycle state.
   */
  IntervalSelector: typeof SubscriptionIntervalSelectorComponent;
  /** The card's top row, holding the title and the badge. */
  ItemHeader: typeof SubscriptionItemHeaderComponent;
  /** Plan title, resolved from the catalog entry or the synced Creem product. */
  ItemTitle: typeof SubscriptionItemTitleComponent;
  /**
   * Current-plan (with a trial's days left), scheduled-plan or recommended
   * badge. Renders nothing for other plans.
   */
  ItemBadge: typeof SubscriptionItemBadgeComponent;
  /**
   * Plan price for the selected cycle, split into amount (`mainClass`),
   * interval (`suffixClass`) and the text after it (`tailClass`).
   */
  ItemPrice: typeof SubscriptionItemPriceComponent;
  /**
   * Unit price breakdown under the price of a unit-based plan the customer
   * has, such as `$10/mo × 3 units`.
   */
  ItemPriceCaption: typeof SubscriptionItemPriceCaptionComponent;
  /**
   * The column holding the unit picker, call to action, cancel button and
   * trial caption. Keeps these rows as tall on every card of a grid.
   */
  ItemActions: typeof SubscriptionItemActionsComponent;
  /**
   * Quantity control for unit-based plans: the checkout quantity on cards
   * that check out, the change-units flow on the card the customer has.
   */
  ItemUnitPicker: typeof SubscriptionUnitPickerComponent;
  /**
   * The plan's call to action: checkout, plan or interval switch, app-owned
   * plan activation, contact sales, or the scheduled plan. Renders nothing on
   * the card the customer has.
   */
  ItemCTA: typeof SubscriptionItemCTAComponent;
  /**
   * Cancel button of the card the customer has. Opens the root's confirmation
   * dialog, and renders nothing on other cards.
   */
  ItemCancel: typeof SubscriptionCancelComponent;
  /** The trial offer under the call to action, such as "14 days free". */
  ItemTrialCaption: typeof SubscriptionItemTrialCaptionComponent;
  /** Plan description, rendered from Markdown. */
  ItemDescription: typeof SubscriptionItemDescriptionComponent;
  /** @deprecated Use `Subscription.ItemUnitPicker`, the same part. */
  UnitPicker: typeof SubscriptionUnitPickerComponent;
  /** @deprecated Use `Subscription.ItemCancel`, the same part. */
  Cancel: typeof SubscriptionCancelComponent;
} = {
  Root: SubscriptionRootComponent,
  Item: SubscriptionItemComponent,
  Grid: SubscriptionGridComponent,
  Group: SubscriptionGroupComponent,
  GroupSelector: SubscriptionGroupSelectorComponent,
  IntervalSelector: SubscriptionIntervalSelectorComponent,
  ItemHeader: SubscriptionItemHeaderComponent,
  ItemTitle: SubscriptionItemTitleComponent,
  ItemBadge: SubscriptionItemBadgeComponent,
  ItemPrice: SubscriptionItemPriceComponent,
  ItemPriceCaption: SubscriptionItemPriceCaptionComponent,
  ItemActions: SubscriptionItemActionsComponent,
  ItemUnitPicker: SubscriptionUnitPickerComponent,
  ItemCTA: SubscriptionItemCTAComponent,
  ItemCancel: SubscriptionCancelComponent,
  ItemTrialCaption: SubscriptionItemTrialCaptionComponent,
  ItemDescription: SubscriptionItemDescriptionComponent,
  UnitPicker: SubscriptionUnitPickerComponent,
  Cancel: SubscriptionCancelComponent,
};

/** Compound one-time product namespace. */
export const Product: {
  /**
   * Owns ownership tracking, upgrade transitions, and checkout for the
   * one-time and repeating products registered inside it.
   */
  Root: typeof ProductRootComponent;
  /**
   * Registers a one-time or repeating product inside `Product.Root`.
   */
  Item: typeof ProductItemComponent;
} = {
  Root: ProductRootComponent,
  Item: ProductItemComponent,
};

/** Compound customer-credits namespace. */
export const Credits: {
  /**
   * Loads the customer's credit balance through the provider's
   * `credits.getBalance` action and exposes it to the slots inside it.
   */
  Root: typeof CreditsRootComponent;
  /**
   * Heading for the credit balance card.
   */
  Title: typeof CreditsTitleComponent;
  /**
   * The numeric credit balance with its unit label.
   */
  Amount: typeof CreditsAmountComponent;
  /**
   * Icon button that re-reads the balance.
   *
   * Call it after an app action that spends credits.
   */
  Refresh: typeof CreditsRefreshComponent;
  /**
   * Renders the last credit API error, or nothing when there is none.
   */
  Error: typeof CreditsErrorComponent;
  /**
   * Loading or idle status text for the balance.
   */
  Status: typeof CreditsStatusComponent;
} = {
  Root: CreditsRootComponent,
  Title: CreditsTitleComponent,
  Amount: CreditsAmountComponent,
  Refresh: CreditsRefreshComponent,
  Error: CreditsErrorComponent,
  Status: CreditsStatusComponent,
};

/**
 * Billing email form and its parts.
 *
 * Unlike the other namespaces it is also a component: `<BillingEmail />` is
 * `<BillingEmail.Root />` with the default layout, so the common case needs no
 * composition.
 */
export const BillingEmail: typeof BillingEmailRootComponent & {
  Root: typeof BillingEmailRootComponent;
  Title: typeof BillingEmailTitleComponent;
  Description: typeof BillingEmailDescriptionComponent;
  Label: typeof BillingEmailLabelComponent;
  Input: typeof BillingEmailInputComponent;
  Save: typeof BillingEmailSaveComponent;
  Status: typeof BillingEmailStatusComponent;
  Error: typeof BillingEmailErrorComponent;
  Retry: typeof BillingEmailRetryComponent;
} = Object.assign(BillingEmailRootComponent, {
  Root: BillingEmailRootComponent,
  Title: BillingEmailTitleComponent,
  Description: BillingEmailDescriptionComponent,
  Label: BillingEmailLabelComponent,
  Input: BillingEmailInputComponent,
  Save: BillingEmailSaveComponent,
  Status: BillingEmailStatusComponent,
  Error: BillingEmailErrorComponent,
  Retry: BillingEmailRetryComponent,
});

export type { CreditsContextValue } from "./creditsContext.js";

export type {
  ConnectedBillingApi,
  ConnectedBillingModel,
  ConnectedTransaction,
  ConnectedTransactionList,
  ProductType,
  SubscriptionPlanType,
  Transition,
} from "./types.js";
