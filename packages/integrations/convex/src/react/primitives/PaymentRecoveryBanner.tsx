import { useMemo } from "react";
import type {
  BillingSnapshotSubscription,
  BillingSnapshot,
  PaymentRecoveryState,
  SubscriptionSnapshot,
} from "../../core/types.js";
import { derivePaymentRecoveryState } from "../../core/selectors.js";
import { defaultBillingLabels, type BillingLabels } from "../../core/i18n.js";
import { partClass, paymentBannerClasses } from "../../core/planCardClasses.js";

/**
 * Subscription-focused payment recovery banner.
 *
 * Reads the billing snapshot or raw subscriptions to derive a recovery state and
 * displays an appropriate warning or blocked message. The app decides whether to
 * block the whole UI — this component only shows the banner.
 *
 * @example
 * ```tsx
 * <PaymentRecoveryBanner snapshot={snapshot} />
 * ```
 */
export const PaymentRecoveryBanner = ({
  snapshot,
  subscriptions,
  recoveryState: externalState,
  className = "",
  unstyled = false,
  labels = defaultBillingLabels,
}: {
  snapshot?: BillingSnapshot | null;
  subscriptions?:
    | SubscriptionSnapshot
    | SubscriptionSnapshot[]
    | BillingSnapshotSubscription
    | BillingSnapshotSubscription[]
    | null;
  recoveryState?: PaymentRecoveryState;
  /** Wins over the default classes: they sit in the `creem-base:` layer. */
  className?: string;
  /** Drop the default classes, keeping only `className`. */
  unstyled?: boolean;
  labels?: BillingLabels;
}) => {
  const state = useMemo<PaymentRecoveryState>(() => {
    if (externalState) return externalState;
    if (subscriptions !== undefined) {
      return derivePaymentRecoveryState(subscriptions);
    }
    if (snapshot) {
      return snapshot.paymentRecoveryState;
    }
    return "none";
  }, [externalState, subscriptions, snapshot]);

  if (state === "none") return null;

  const isBlocked = state === "blocked";

  return (
    <div
      role="alert"
      className={partClass(
        unstyled,
        `${paymentBannerClasses.root} ${
          isBlocked
            ? paymentBannerClasses.blocked
            : paymentBannerClasses.warning
        }`,
        className,
      )}
    >
      {isBlocked
        ? labels.paymentRecovery.blocked
        : labels.paymentRecovery.warning}
    </div>
  );
};
