import type { BillingGate } from "../core/billingGate.js";

/**
 * The enclosing `Subscription.Root`'s billing gate, for parts that send their
 * own billing calls inside it (`ScheduledChangeBanner`, `Product.Root`). Absent
 * outside any root, where those parts keep their standalone behaviour.
 */
export const BILLING_GATE_CONTEXT_KEY = Symbol("creem-billing-gate");

export type BillingGateContextValue = {
  gate: BillingGate;
  /** Whether the root allows resume and undo for its default entity now. */
  allowsDefaultResume: () => boolean;
  /** The entity the root shows, which a part sends as `expectedEntityId`. */
  displayedEntityId: () => string | undefined;
  /**
   * The root names an entity, so it only starts checkouts for it: billing
   * widgets for the default entity render nothing inside it.
   */
  purchaseOnly: () => boolean;
};

const warned = new Set<string>();

/** Says once per widget why it renders nothing inside a purchase-only root. */
export const warnHiddenInPurchaseOnlyRoot = (name: string): void => {
  if (warned.has(name)) return;
  warned.add(name);
  console.warn(
    `[creem] <${name}> renders nothing inside a <Subscription.Root entityId>, which only starts checkouts for that entity.`,
  );
};
