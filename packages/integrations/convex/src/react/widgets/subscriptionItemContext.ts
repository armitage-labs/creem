import { createContext, useContext } from "react";
import type { SubscriptionItemContextValue } from "../../core/subscriptionItem.js";

export type { SubscriptionItemContextValue };

export const SubscriptionItemContext = createContext<
  SubscriptionItemContextValue | undefined
>(undefined);

/** Hook to access the current Subscription.Item context. Throws if used outside a Subscription.Item. */
export const useSubscriptionItem = (): SubscriptionItemContextValue => {
  const ctx = useContext(SubscriptionItemContext);
  if (!ctx) {
    throw new Error(
      "useSubscriptionItem must be used inside a <Subscription.Item> component",
    );
  }
  return ctx;
};
