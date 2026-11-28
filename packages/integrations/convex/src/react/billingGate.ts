import { useEffect, useLayoutEffect, useState } from "react";
import { createBillingGate, type BillingGate } from "../core/billingGate.js";

/**
 * `useLayoutEffect` in the browser, so a value is current from the commit on,
 * and `useEffect` on the server, where React 18 warns on layout effects.
 */
export const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * A root's billing gate. It reads the entity the root bills as of the latest
 * commit, so a call sent after an awaited guard sees the current scope.
 */
export const useBillingGate = (entityId: string | undefined): BillingGate => {
  const [scope] = useState(() => {
    let current = entityId;
    return {
      gate: createBillingGate(() => current),
      setEntityId: (next: string | undefined) => {
        current = next;
      },
    };
  });
  useIsomorphicLayoutEffect(() => {
    scope.setEntityId(entityId);
  }, [scope, entityId]);
  return scope.gate;
};
