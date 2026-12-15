import type { CheckoutIntent } from "./types.js";

const STORAGE_KEY = "creem:pending-checkout";

/**
 * Tiny sessionStorage-based helper for the "save intent → sign in → resume" pattern.
 *
 * Usage:
 * 1. In `onBeforeCheckout`, call `pendingCheckout.save(intent)` then open sign-in
 * 2. After auth completes, call `pendingCheckout.load()` — returns the intent and auto-clears
 * 3. Resume checkout with the loaded intent (e.g. call `checkouts.create` manually)
 */
export const pendingCheckout = {
  save(intent: CheckoutIntent): void {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(intent));
    } catch {
      // sessionStorage unavailable (SSR, private browsing quota) — silently ignore
    }
  },

  /**
   * Read the stored intent WITHOUT clearing it.
   *
   * Prefer this over `load()` inside a React effect: React StrictMode invokes
   * effects twice (mount → cleanup → mount), so a consuming read on the first
   * invocation destroys the intent before the second one can act on it. Peek,
   * then `clear()` once you actually commit to resuming the checkout.
   */
  peek(): CheckoutIntent | null {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as CheckoutIntent;
    } catch {
      return null;
    }
  },

  load(): CheckoutIntent | null {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      sessionStorage.removeItem(STORAGE_KEY);
      return JSON.parse(raw) as CheckoutIntent;
    } catch {
      return null;
    }
  },

  clear(): void {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // silently ignore
    }
  },
};

/**
 * Whether a saved intent belongs to a root that bills `entityId` (`undefined`
 * for the caller's default entity). An intent saved without `entityId`,
 * including one saved before the field existed, belongs to the default entity.
 */
export const isCheckoutIntentFor = (
  intent: CheckoutIntent,
  entityId: string | undefined,
): boolean => (intent.entityId ?? undefined) === entityId;
