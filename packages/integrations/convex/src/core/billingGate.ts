import { ConvexError } from "convex/values";

/**
 * The entity a billing call was started for, and the entity it bills.
 * `undefined` is the caller's default entity: every subscription command
 * (update, cancel, resume, undo, app-plan activation) bills it, a checkout
 * bills the entity its root named when the person chose.
 */
export type BillingCall = {
  startedFor: string | undefined;
  bills: string | undefined;
};

/** What a refused call throws, shown where the action's error is shown. */
export const BILLING_SCOPE_CHANGED_MESSAGE =
  "The billing entity changed, so nothing was sent";

/**
 * The one way a root sends a billing mutation or a checkout. A call goes out
 * only while the root still bills the entity it was started for, and bills
 * that same entity: so no call reaches the default entity while the root
 * names another one, whatever path or composed part started it.
 */
export type BillingGate = {
  /** The entity the root bills now: `undefined` for the default one. */
  entityId: () => string | undefined;
  /** Whether a call started now for the default entity would go out. */
  allowsDefaultEntity: () => boolean;
  send: <T>(call: BillingCall, request: () => Promise<T>) => Promise<T>;
};

export const createBillingGate = (
  currentEntityId: () => string | undefined,
): BillingGate => ({
  entityId: currentEntityId,
  allowsDefaultEntity: () => currentEntityId() === undefined,
  send: async (call, request) => {
    const current = currentEntityId();
    if (call.startedFor !== current || call.bills !== current) {
      throw new ConvexError(BILLING_SCOPE_CHANGED_MESSAGE);
    }
    return await request();
  },
});
