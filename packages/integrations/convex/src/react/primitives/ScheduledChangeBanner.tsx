import {
  partClass,
  scheduledBannerClasses,
} from "../../core/planCardClasses.js";
import {
  defaultBillingLabels,
  type BillingDateFormatInput,
  type BillingLabels,
} from "../../core/i18n.js";
import { hiddenInPurchaseOnlyRoot } from "../billingGate.js";

/**
 * Notice for a scheduled cancellation or an app-side period-end update.
 *
 * Reads no provider: it shows the state it's given and calls only the
 * `onResume` and `onUndoUpdate` handlers you pass. (The Svelte banner can
 * derive them from the billing model for a `subscriptionId`.)
 */
const ScheduledChangeBannerContent = ({
  cancelAtPeriodEnd = false,
  currentPeriodEnd = null,
  scheduledUpdate = null,
  className = "",
  unstyled = false,
  isLoading = false,
  onResume,
  onUndoUpdate,
  scheduledUpdateLabel,
  labels = defaultBillingLabels,
  formatDate,
}: {
  cancelAtPeriodEnd?: boolean;
  currentPeriodEnd?: string | null;
  scheduledUpdate?: { effectiveAt?: unknown } | null;
  className?: string;
  /** Drop the built-in classes, keeping only `className`. */
  unstyled?: boolean;
  isLoading?: boolean;
  onResume?: () => void;
  onUndoUpdate?: () => void;
  scheduledUpdateLabel?: string | null;
  labels?: BillingLabels;
  formatDate?: (input: BillingDateFormatInput) => string;
}) => {
  const hasScheduledUpdate = scheduledUpdate != null;
  if (!cancelAtPeriodEnd && !hasScheduledUpdate) {
    return null;
  }

  const resolvedPeriodEnd =
    hasScheduledUpdate && typeof scheduledUpdate.effectiveAt === "string"
      ? scheduledUpdate.effectiveAt
      : currentPeriodEnd;
  const formattedPeriodEnd = resolvedPeriodEnd
    ? (formatDate ?? (({ date }) => date.toLocaleDateString()))({
        date: new Date(resolvedPeriodEnd),
      })
    : undefined;

  const base = (classes: string) => (unstyled ? "" : classes);

  return (
    <div
      className={partClass(unstyled, scheduledBannerClasses.root, className)}
    >
      <div className={base(scheduledBannerClasses.layout)}>
        <div className={base(scheduledBannerClasses.text)}>
          <p className={base(scheduledBannerClasses.title)}>
            {hasScheduledUpdate
              ? labels.scheduledChange.updateScheduled
              : labels.scheduledChange.cancellationScheduled}
          </p>
          <p className={base(scheduledBannerClasses.description)}>
            {hasScheduledUpdate
              ? labels.scheduledChange.updateAtPeriodEnd(formattedPeriodEnd)
              : labels.scheduledChange.accessUntilPeriodEnd(formattedPeriodEnd)}
          </p>
          {hasScheduledUpdate && scheduledUpdateLabel && (
            <p className={base(scheduledBannerClasses.detail)}>
              {labels.scheduledChange.targetUpdate(scheduledUpdateLabel)}
            </p>
          )}
        </div>
        {hasScheduledUpdate && onUndoUpdate ? (
          <button
            type="button"
            className={base(scheduledBannerClasses.action)}
            disabled={isLoading}
            onClick={onUndoUpdate}
          >
            {isLoading
              ? labels.scheduledChange.resuming
              : labels.scheduledChange.undoUpdate}
          </button>
        ) : !hasScheduledUpdate && onResume ? (
          <button
            type="button"
            className={base(scheduledBannerClasses.action)}
            disabled={isLoading}
            onClick={onResume}
          >
            {isLoading
              ? labels.scheduledChange.resuming
              : labels.scheduledChange.undoCancellation}
          </button>
        ) : null}
      </div>
    </div>
  );
};

export const ScheduledChangeBanner = hiddenInPurchaseOnlyRoot(
  "ScheduledChangeBanner",
  ScheduledChangeBannerContent,
);
