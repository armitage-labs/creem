import type { ChangeEvent } from "react";
import { defaultBillingLabels } from "../../core/i18n.js";

/**
 * Stepper input used by `Subscription.UnitPicker`.
 *
 * Exported so a replacement unit control can match the built-in styling.
 */
export const NumberInput = ({
  value = 1,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
  step = 1,
  compact = false,
  disabled = false,
  className = "",
  unstyled = false,
  decreaseLabel = defaultBillingLabels.accessibility.decreaseValue,
  increaseLabel = defaultBillingLabels.accessibility.increaseValue,
  valueLabel = defaultBillingLabels.accessibility.valueInput,
  onValueChange,
}: {
  value?: number;
  min?: number;
  max?: number;
  step?: number;
  compact?: boolean;
  disabled?: boolean;
  className?: string;
  /** Drop the built-in classes, keeping only `className`. */
  unstyled?: boolean;
  decreaseLabel?: string;
  increaseLabel?: string;
  /** Accessible name for the value input. The visible "Units" text is a sibling, not a <label>. */
  valueLabel?: string;
  onValueChange?: (value: number) => void;
}) => {
  const clamp = (candidate: number) => Math.min(max, Math.max(min, candidate));

  const setValue = (candidate: number) => {
    const next = clamp(candidate);
    onValueChange?.(next);
  };

  // Built-in classes sit in the base layer, so an app class always wins. The
  // icons keep their size as attributes, so they still show when unstyled.
  const base = (classes: string) => (unstyled ? "" : classes);

  const decrement = () => setValue((value ?? 0) - step);
  const increment = () => setValue((value ?? 0) + step);

  const handleInput = (e: ChangeEvent<HTMLInputElement>) => {
    const parsed = Number(e.currentTarget.value);
    if (!Number.isFinite(parsed)) return;
    setValue(parsed);
  };

  return (
    <div
      className={unstyled ? className : `creem-base:number-input ${className}`}
    >
      <button
        type="button"
        aria-label={decreaseLabel}
        disabled={disabled}
        className={base("creem-base:icon-button-sm")}
        onClick={decrement}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 256 256"
          width="16"
          height="16"
          fill="currentColor"
          className={base(
            "creem-base:h-4 creem-base:w-4 creem-base:text-foreground-on-tonal",
          )}
        >
          <path d="M216,128a12,12,0,0,1-12,12H52a12,12,0,0,1,0-24H204A12,12,0,0,1,216,128Z" />
        </svg>
      </button>

      <input
        type="number"
        aria-label={valueLabel}
        {...(Number.isFinite(min) ? { min } : {})}
        {...(Number.isFinite(max) ? { max } : {})}
        step={step}
        className={base(
          `creem-base:input-ghost ${compact ? "creem-base:number-input-value-compact" : "creem-base:number-input-value"} creem-base:max-w-12 creem-base:input-no-spinner`,
        )}
        value={value}
        disabled={disabled}
        onChange={handleInput}
      />

      <button
        type="button"
        aria-label={increaseLabel}
        disabled={disabled}
        className={base("creem-base:icon-button-sm")}
        onClick={increment}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 256 256"
          width="16"
          height="16"
          fill="currentColor"
          className={base(
            "creem-base:h-4 creem-base:w-4 creem-base:text-foreground-on-tonal",
          )}
        >
          <path d="M216,128a12,12,0,0,1-12,12H140v64a12,12,0,0,1-24,0V140H52a12,12,0,0,1,0-24h64V52a12,12,0,0,1,24,0v64h64A12,12,0,0,1,216,128Z" />
        </svg>
      </button>
    </div>
  );
};
