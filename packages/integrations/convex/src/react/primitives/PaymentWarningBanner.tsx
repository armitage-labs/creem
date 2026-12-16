import { useMemo } from "react";
import type { PaymentSnapshot } from "../../core/types.js";
import { defaultBillingLabels, type BillingLabels } from "../../core/i18n.js";
import { partClass, paymentBannerClasses } from "../../core/planCardClasses.js";

/**
 * Warning banner for a pending, refunded, or partially refunded payment.
 */
export const PaymentWarningBanner = ({
  payment,
  className = "",
  unstyled = false,
  labels = defaultBillingLabels,
}: {
  payment?: PaymentSnapshot | null;
  /** Wins over the default classes: they sit in the `creem-base:` layer. */
  className?: string;
  /** Drop the default classes, keeping only `className`. */
  unstyled?: boolean;
  labels?: BillingLabels;
}) => {
  const activePayment = payment ?? null;

  const message = useMemo(() => {
    if (!activePayment || activePayment.status === "paid") return null;
    if (activePayment.status === "pending")
      return labels.paymentWarning.pending;
    if (activePayment.status === "partially_refunded")
      return labels.paymentWarning.partiallyRefunded;
    return labels.paymentWarning.refunded;
  }, [activePayment, labels]);

  if (!message) return null;

  return (
    <div
      className={partClass(
        unstyled,
        `${paymentBannerClasses.root} ${paymentBannerClasses.warning}`,
        className,
      )}
    >
      {message}
    </div>
  );
};
