import { pendingCheckout } from "./pendingCheckout.js";
import type { CheckoutIntent } from "./types.js";

/**
 * A root's hold on the saved checkout intent it's resuming.
 *
 * The intent stays saved until its checkout is sent or the guard declines it,
 * so a root that unmounts while its guard waits leaves it for the next root
 * to resume. While a root holds the claim, no other root on the page resumes
 * the same intent, so it's never sent twice.
 */
export type PendingCheckoutClaim = {
  /** Lets another root resume the intent: this one won't send it. */
  release: () => void;
  /** The checkout was sent, or the guard declined it: the intent is used. */
  settle: () => void;
};

const keyOf = (intent: CheckoutIntent) => JSON.stringify(intent);
const claims = new Map<string, object>();

/** Whether another root is resuming this intent now. */
export const isPendingCheckoutClaimed = (intent: CheckoutIntent): boolean =>
  claims.has(keyOf(intent));

/** Claim a saved intent, or `null` when another root is resuming it. */
export const claimPendingCheckout = (
  intent: CheckoutIntent,
): PendingCheckoutClaim | null => {
  const key = keyOf(intent);
  if (claims.has(key)) return null;
  const token = {};
  claims.set(key, token);
  const release = () => {
    if (claims.get(key) === token) claims.delete(key);
  };
  return {
    release,
    settle: () => {
      release();
      const saved = pendingCheckout.peek();
      if (saved && keyOf(saved) === key) pendingCheckout.clear();
    },
  };
};
