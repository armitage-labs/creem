import {
  createElement,
  useContext,
  useEffect,
  useInsertionEffect,
  useState,
  type ComponentType,
} from "react";
import { createBillingGate, type BillingGate } from "../core/billingGate.js";
import { SubscriptionContext } from "./widgets/subscriptionContext.js";

/**
 * `useInsertionEffect` in the browser, so a value is current before any
 * descendant's layout effect of the same commit runs, and `useEffect` on the
 * server, where React 18 warns on layout effects.
 */
export const useIsomorphicInsertionEffect =
  typeof window === "undefined" ? useEffect : useInsertionEffect;

/**
 * A root's billing gate. It reads the entity the root bills as of the commit
 * in progress, so a call sent after an awaited guard, or from a descendant's
 * layout effect, sees the current scope.
 */
export const useBillingGate = (entityId: string | undefined): BillingGate => {
  const [scope] = useState(() => {
    let current = entityId;
    let open = true;
    return {
      gate: createBillingGate(
        () => current,
        () => open,
      ),
      setEntityId: (next: string | undefined) => {
        current = next;
      },
      setOpen: (next: boolean) => {
        open = next;
      },
    };
  });
  useIsomorphicInsertionEffect(() => {
    scope.setEntityId(entityId);
  }, [scope, entityId]);
  // A checkout still awaiting its guard when the root unmounts sends nothing.
  // Closed while React removes the root, not in the passive cleanup after
  // the commit: a guard that resolves in between, for example in the
  // replacement's layout effect, already finds it closed. Reopened on mount,
  // so React's StrictMode remount keeps the gate usable.
  useIsomorphicInsertionEffect(() => {
    scope.setOpen(true);
    return () => scope.setOpen(false);
  }, [scope]);
  return scope.gate;
};

const warned = new Set<string>();

/**
 * Billing widgets that read or change the default entity's billing render
 * nothing inside a `Subscription.Root` that names an entity: that root is
 * purchase-only, and they would act on another entity than the one it bills.
 * The wrapped widget isn't mounted there, so it makes no call at all.
 */
export const hiddenInPurchaseOnlyRoot = <P extends object>(
  name: string,
  Component: ComponentType<P>,
) => {
  const Widget = (props: P) => {
    const purchaseOnly = useContext(SubscriptionContext)?.purchaseOnly === true;
    useEffect(() => {
      if (!purchaseOnly || warned.has(name)) return;
      warned.add(name);
      console.warn(
        `[creem] <${name}> renders nothing inside a <Subscription.Root entityId>, which only starts checkouts for that entity.`,
      );
    }, [purchaseOnly]);
    return purchaseOnly ? null : createElement(Component, props);
  };
  Widget.displayName = name;
  return Widget;
};
