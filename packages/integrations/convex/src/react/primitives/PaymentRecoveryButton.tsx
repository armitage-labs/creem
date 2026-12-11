import { useState, useCallback, type PropsWithChildren } from "react";
import { hiddenInPurchaseOnlyRoot } from "../billingGate.js";
import { useConvex } from "convex/react";
import { defaultBillingLabels, type BillingLabels } from "../../core/i18n.js";
import {
  getBillingErrorMessage,
  SHARED_CUSTOMER_ERROR_CODE,
} from "../../core/convexError.js";
import { useCreemConvex } from "../CreemConvexProvider.js";
import type { CustomerPortalUrlFunction } from "../../core/connectedApi.js";
import {
  partClass,
  paymentRecoveryButtonClasses,
} from "../../core/planCardClasses.js";

/**
 * Button that opens the Creem customer portal for payment recovery.
 *
 * Reads `customers.portalUrl` from `<CreemConvexProvider>` like every other
 * connected widget. Pass `portalUrl` explicitly only when rendering outside a
 * provider. Renders nothing when no portal action is available.
 *
 * @example
 * ```tsx
 * <PaymentRecoveryButton>Update payment method</PaymentRecoveryButton>
 * ```
 */
const PaymentRecoveryButtonContent = ({
  portalUrl,
  className = "",
  errorClassName = "",
  unstyled = false,
  labels = defaultBillingLabels,
  children,
}: PropsWithChildren<{
  /** Override the provider's `customers.portalUrl` action. */
  portalUrl?: CustomerPortalUrlFunction;
  /** The button's classes; they win over its defaults. */
  className?: string;
  /** The error message's classes; they win over its defaults. */
  errorClassName?: string;
  /** Drop the default classes, keeping only `className` and `errorClassName`. */
  unstyled?: boolean;
  labels?: BillingLabels;
}>) => {
  const provider = useCreemConvex();
  const resolvedPortalUrl = portalUrl ?? provider?.api?.customers?.portalUrl;
  const client = useConvex();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClick = useCallback(async () => {
    if (!resolvedPortalUrl) return;
    setIsLoading(true);
    setError(null);
    try {
      const result = await client.action(resolvedPortalUrl, {});
      window.location.href = result.url;
    } catch (err) {
      setError(
        getBillingErrorMessage(
          err,
          labels.portal.failedToOpen,
          labels.subscription,
          {
            [SHARED_CUSTOMER_ERROR_CODE]: labels.portal.sharedCustomer,
          },
        ),
      );
      setIsLoading(false);
    }
  }, [
    client,
    labels.portal.failedToOpen,
    labels.portal.sharedCustomer,
    labels.subscription,
    resolvedPortalUrl,
  ]);

  if (!resolvedPortalUrl) return null;

  return (
    <>
      <button
        type="button"
        className={partClass(
          unstyled,
          paymentRecoveryButtonClasses.button,
          className,
        )}
        disabled={isLoading}
        onClick={handleClick}
      >
        {isLoading
          ? labels.paymentRecovery.openingPortal
          : (children ?? labels.paymentRecovery.updatePaymentMethod)}
      </button>
      {error && (
        <p
          role="alert"
          className={partClass(
            unstyled,
            paymentRecoveryButtonClasses.error,
            errorClassName,
          )}
        >
          {error}
        </p>
      )}
    </>
  );
};

export const PaymentRecoveryButton = hiddenInPurchaseOnlyRoot(
  "PaymentRecoveryButton",
  PaymentRecoveryButtonContent,
);
