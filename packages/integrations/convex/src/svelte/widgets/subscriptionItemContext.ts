import { getContext } from "svelte";
import type { SubscriptionItemContextValue } from "../../core/subscriptionItem.js";

export type { SubscriptionItemContextValue };

export const SUBSCRIPTION_ITEM_CONTEXT_KEY = Symbol(
  "creem.subscription.item.context",
);

/** Get the current Subscription.Item context. Throws if used outside a Subscription.Item. */
export const getSubscriptionItemContext = (): SubscriptionItemContextValue => {
  const ctx = getContext<SubscriptionItemContextValue | undefined>(
    SUBSCRIPTION_ITEM_CONTEXT_KEY,
  );
  if (!ctx) {
    throw new Error(
      "getSubscriptionItemContext must be used inside a <Subscription.Item> component",
    );
  }
  return ctx;
};
