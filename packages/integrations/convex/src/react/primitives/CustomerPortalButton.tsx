import { useState, type PropsWithChildren } from "react";
import { defaultBillingLabels, type BillingLabels } from "../../core/i18n.js";

/**
 * Styled button for opening the customer billing portal.
 *
 * A low-level primitive that calls nothing on its own. `BillingPortal` is the
 * connected widget that resolves the portal URL for you.
 */
export const CustomerPortalButton = ({
  href,
  disabled = false,
  className = "",
  onOpenPortal,
  labels = defaultBillingLabels,
  children,
}: PropsWithChildren<{
  href?: string;
  disabled?: boolean;
  className?: string;
  onOpenPortal?: () => Promise<void> | void;
  labels?: BillingLabels;
}>) => {
  const [isLoading, setIsLoading] = useState(false);

  const handleClick = async () => {
    if (disabled || isLoading || !onOpenPortal) return;
    setIsLoading(true);
    try {
      await onOpenPortal();
    } finally {
      setIsLoading(false);
    }
  };

  if (onOpenPortal) {
    return (
      <button
        type="button"
        className={`${className || "creem-button-outline"} disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer`}
        disabled={disabled}
        onClick={handleClick}
      >
        {children ??
          (isLoading ? labels.portal.loading : labels.portal.manageBilling)}
      </button>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className || "creem-button-outline"}
    >
      {children ?? labels.portal.manageBilling}
    </a>
  );
};
