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
};
