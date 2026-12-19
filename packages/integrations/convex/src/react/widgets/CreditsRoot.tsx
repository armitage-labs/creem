import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { hiddenInPurchaseOnlyRoot } from "../billingGate.js";
import {
  ENTITY_CHANGED_ERROR_CODE,
  expectedEntityArg,
} from "../../core/billingGate.js";
import { useConvex } from "convex/react";
import {
  requireCreemConvexApi,
  useCreemConvex,
} from "../CreemConvexProvider.js";
import { CreditsContext, type CreditsContextValue } from "./creditsContext.js";
import {
  CreditsAmount,
  CreditsError,
  CreditsRefresh,
  CreditsTitle,
} from "./CreditsSlots.js";
import { resolveBillingI18n } from "../../core/i18n.js";
import {
  getConvexErrorCode,
  getBillingErrorMessage,
} from "../../core/convexError.js";

const CreditsRootContent = ({
  unitLabel = "credits",
  className,
  class: classProp,
  children,
}: {
  unitLabel?: string;
  class?: string;
  className?: string;
  children?: ReactNode | ((credits: CreditsContextValue) => ReactNode);
}) => {
  const provider = useCreemConvex();
  const i18n = useMemo(
    () => resolveBillingI18n(provider?.i18n),
    [provider?.i18n],
  );
  const resolvedApi = requireCreemConvexApi("Credits.Root", provider);
  const client = useConvex();
  const getBalanceRef = resolvedApi.credits?.getBalance;

  const [balance, setBalance] = useState<string | null>(null);
  // The entity of the balance shown: a refresh expects that one, so the server
  // refuses one that would read (and provision) another entity's credits.
  const [balanceEntityId, setBalanceEntityId] = useState<string | undefined>(
    undefined,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Internal loader. `isCurrent` lets the initial load bail out if the widget
  // unmounted before the balance arrived. It is deliberately NOT exposed on the
  // public `refresh`: that is typed `() => Promise<void>`, so a consumer writing
  // `onClick={credits.refresh}` would pass a DOM event into this slot and every
  // `isCurrent()` call — including the ones in `catch` and `finally` — would
  // throw a TypeError, surfacing as an unhandled rejection with no error UI.
  const loadBalance = useCallback(
    async (isCurrent: () => boolean, expectedEntityId?: string) => {
      if (!getBalanceRef) {
        setError(i18n.labels.credits.apiNotConfigured);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const result = await client.action(
          getBalanceRef,
          expectedEntityArg(expectedEntityId),
        );
        if (!isCurrent()) return;
        setBalance(result?.balance ?? "0");
        setBalanceEntityId(result?.entityId);
      } catch (cause) {
        if (!isCurrent()) return;
        // The balance shown is another entity's now: drop it, so the next
        // refresh loads the current entity's instead of retrying the old one.
        if (getConvexErrorCode(cause) === ENTITY_CHANGED_ERROR_CODE) {
          setBalance(null);
          setBalanceEntityId(undefined);
        }
        setError(
          getBillingErrorMessage(
            cause,
            i18n.labels.credits.loadFailed,
            i18n.labels.subscription,
          ),
        );
      } finally {
        if (isCurrent()) setLoading(false);
      }
    },
    [client, getBalanceRef, i18n.labels.credits, i18n.labels.subscription],
  );

  // The first load expects nothing; a refresh expects the entity shown.
  const refresh = useCallback(
    () => loadBalance(() => true, balanceEntityId),
    [balanceEntityId, loadBalance],
  );

  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => {
      void loadBalance(() => active);
    }, 0);
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [loadBalance]);

  const contextValue = useMemo(
    () => ({
      balance,
      loading,
      error,
      unitLabel,
      labels: i18n.labels,
      refresh,
    }),
    [balance, error, i18n.labels, loading, refresh, unitLabel],
  );

  return (
    <CreditsContext.Provider value={contextValue}>
      <section
        className={`w-full max-w-sm space-y-4 creem-radius-xl border creem-border-border-subtle creem-bg-surface-base p-6 creem-text-foreground-default ${className ?? classProp ?? ""}`}
      >
        {typeof children === "function"
          ? children(contextValue)
          : (children ?? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <CreditsTitle />
                  <CreditsRefresh />
                </div>
                <CreditsAmount />
                <CreditsError />
              </>
            ))}
      </section>
    </CreditsContext.Provider>
  );
};

export const CreditsRoot = hiddenInPurchaseOnlyRoot(
  "Credits.Root",
  CreditsRootContent,
);
