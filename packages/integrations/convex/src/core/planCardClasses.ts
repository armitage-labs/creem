/**
 * Default classes of the plan card and its parts, shared by React and Svelte.
 *
 * Every class sits in the `creem-base:` variant, so it lands in the base
 * cascade layer and an app's own class on the same part always wins. With
 * `unstyled`, a part keeps only the app's class.
 */
import type { PlanCardState } from "./planCard.js";

/** The part's default classes followed by the app's, or the app's alone when unstyled. */
export const partClass = (
  unstyled: boolean,
  defaults: string,
  className: string | undefined,
): string =>
  unstyled
    ? (className ?? "")
    : className
      ? `${defaults} ${className}`
      : defaults;

const CTA_BUTTON =
  "creem-base:w-full creem-base:disabled:cursor-not-allowed creem-base:disabled:opacity-60";

export const planCardClasses = {
  frame:
    "creem-base:relative creem-base:flex creem-base:flex-col creem-base:rounded-2xl creem-base:bg-surface-base creem-base:p-6",
  frameRecommended:
    "creem-base:border-2 creem-base:border-primary-border-default",
  header:
    "creem-base:mb-3 creem-base:flex creem-base:h-5 creem-base:items-center creem-base:justify-between creem-base:gap-2",
  title: "creem-base:title-s creem-base:text-foreground-default",
  badge: {
    faded: "creem-base:badge-faded-sm",
    filled: "creem-base:badge-filled-sm",
  },
  price: "creem-base:flex creem-base:items-baseline creem-base:gap-1",
  priceMain: "creem-base:heading-s creem-base:text-foreground-default",
  priceSuffix: "creem-base:title-s creem-base:text-foreground-placeholder",
  priceTail: "creem-base:title-s creem-base:text-foreground-placeholder",
  priceCaption:
    "creem-base:label-m creem-base:mt-1 creem-base:text-foreground-placeholder",
  actions:
    "creem-base:mb-4 creem-base:mt-6 creem-base:flex creem-base:flex-col creem-base:gap-2",
  cta: {
    filled: `creem-base:button-filled ${CTA_BUTTON}`,
    faded: `creem-base:button-faded ${CTA_BUTTON}`,
    scheduled:
      "creem-base:button-faded creem-base:w-full creem-base:cursor-not-allowed creem-base:opacity-70",
    appPlan:
      "creem-base:button-faded creem-base:w-full creem-base:disabled:cursor-not-allowed creem-base:disabled:opacity-50",
    contact: "creem-base:button-outline creem-base:w-full",
    unconfigured: "creem-base:body-m creem-base:text-foreground-muted",
  },
  cancel: "creem-base:button-outline creem-base:w-full",
  trialCaption: "creem-base:label-m creem-base:text-foreground-placeholder",
  // `creem-prose` styles the Markdown inside the description. It is a plain
  // class, not a utility, so `unstyled` drops it with the rest.
  description:
    "creem-prose creem-base:w-full creem-base:pt-4 creem-base:body-m creem-base:text-foreground-default",
  unitPicker: {
    root: "creem-base:flex creem-base:w-full creem-base:flex-col creem-base:gap-2",
    row: "creem-base:flex creem-base:w-full creem-base:items-center creem-base:justify-between creem-base:rounded-xl creem-base:bg-surface-subtle creem-base:py-2 creem-base:pl-4 creem-base:pr-2",
    label: "creem-base:label-m creem-base:text-foreground-default",
    actions:
      "creem-base:flex creem-base:w-full creem-base:items-center creem-base:gap-2",
    secondary: "creem-base:button-faded creem-base:h-8 creem-base:w-full",
    primary:
      "creem-base:button-filled creem-base:h-8 creem-base:w-full creem-base:disabled:cursor-not-allowed creem-base:disabled:opacity-50",
  },
} as const;

/**
 * Classes of `ItemActions`, the column under the price.
 *
 * Its minimum height keeps the call-to-action row, and the trial caption row
 * under it when `ItemTrialCaption` is placed, as tall on every card of a
 * grid: an active card without an action, or a switch card next to a
 * sibling's unit controls, would otherwise end higher than its neighbours and
 * push the descriptions out of line.
 */
export const planCardActionsClass = (
  state: Pick<PlanCardState, "reserveUnitActionHeight">,
): string =>
  state.reserveUnitActionHeight
    ? `${planCardClasses.actions} creem-base:min-h-[4.5rem] has-[[data-part=trial-caption]]:creem-base:min-h-[calc(5rem+var(--et-type-label-m-line-height-desktop))]`
    : `${planCardClasses.actions} creem-base:min-h-8 has-[[data-part=trial-caption]]:creem-base:min-h-[calc(2.5rem+var(--et-type-label-m-line-height-desktop))]`;

/**
 * Classes for the parts of every card under a root, keyed by part and, for a
 * part with inner elements, by element. Svelte's `Subscription.Root` takes it as
 * `classes`, React's as `classNames`.
 *
 * Each class lands after the part's defaults, like a class passed to the part
 * itself, and `unstyled` strips only the defaults. A part's own class prop for
 * the same element replaces the root's class there.
 */
export type PlanCardPartClasses = {
  /** The card frame. */
  card?: string;
  header?: string;
  title?: string;
  badge?: string;
  price?: {
    /** The row holding the price. */
    root?: string;
    /** The amount, or a label such as "Free". */
    main?: string;
    /** The interval, such as `/mo`. */
    suffix?: string;
    /** The text after the interval. */
    tail?: string;
  };
  priceCaption?: string;
  actions?: string;
  unitPicker?: {
    root?: string;
    row?: string;
    label?: string;
    actions?: string;
    secondary?: string;
    primary?: string;
    numberInput?: string;
  };
  cta?: string;
  cancel?: string;
  trialCaption?: string;
  description?: string;
  /**
   * The root's error message: a failed action, such as a refused activation,
   * or (in Svelte) a billing model that failed to load.
   */
  actionError?: string;
};

/**
 * Default classes of an error message box, such as the root's message for a
 * failed action or load. The error colour roles carry their own dark variant.
 */
export const actionErrorClasses =
  "creem-base:rounded-lg creem-base:border creem-base:border-error-border-subtle creem-base:bg-error-surface-subtle creem-base:px-3 creem-base:py-2 creem-base:text-sm creem-base:text-error-foreground-default";

/**
 * Default classes of an error line under a widget's action, on the page's own
 * background: `error-foreground-muted` is the error role that reads as an
 * error there, in light and dark.
 */
export const errorTextClasses =
  "creem-base:text-sm creem-base:text-error-foreground-muted";

/** Default classes of `Subscription.Root`'s cancel and switch confirmations. */
export const confirmDialogClasses = {
  backdrop: "creem-base:dialog-backdrop",
  positioner: "creem-base:dialog-positioner",
  content: "creem-base:dialog-content",
  close:
    "creem-base:icon-button-ghost-sm creem-base:absolute creem-base:right-2 creem-base:top-2",
  closeIcon: "creem-base:h-4 creem-base:w-4",
  title: "creem-base:dialog-title",
  description: "creem-base:dialog-description",
  actions: "creem-base:dialog-actions",
  danger: "creem-base:dialog-action-danger",
  confirm: "creem-base:button-filled creem-base:h-8 creem-base:w-full",
  dismiss: "creem-base:button-faded creem-base:h-8 creem-base:w-full",
  change:
    "creem-base:my-3 creem-base:flex creem-base:flex-col creem-base:gap-1 creem-base:rounded-lg creem-base:bg-surface-subtle creem-base:px-3 creem-base:py-2.5",
  changeFrom: "creem-base:label-m creem-base:text-foreground-muted",
  changeTo: "creem-base:label-m creem-base:text-foreground-default",
  changeMeta: "creem-base:body-s creem-base:text-foreground-placeholder",
} as const;

/** Default classes of `ScheduledChangeBanner`. */
export const scheduledBannerClasses = {
  root: "creem-base:rounded-xl creem-base:bg-surface-base creem-base:p-6",
  layout:
    "creem-base:flex creem-base:flex-col creem-base:gap-6 md:creem-base:flex-row md:creem-base:items-start md:creem-base:justify-between md:creem-base:gap-4",
  text: "creem-base:space-y-2",
  title: "creem-base:title-s creem-base:text-foreground-default",
  description: "creem-base:body-m creem-base:text-foreground-muted",
  detail: "creem-base:label-m creem-base:text-foreground-default",
  action:
    "creem-base:button-faded creem-base:h-8 creem-base:shrink-0 creem-base:disabled:cursor-not-allowed creem-base:disabled:opacity-50",
} as const;

/**
 * Default classes of the payment status banners and the payment recovery
 * button. The banner keeps the warning roles (the error roles once access is
 * blocked); the button is the package's primary action, the way forward,
 * not a destructive one.
 */
export const paymentBannerClasses = {
  root: "creem-base:body-m creem-base:radius-m creem-base:border creem-base:px-4 creem-base:py-3",
  warning:
    "creem-base:border-warning-border-subtle creem-base:bg-warning-surface-subtle creem-base:text-warning-foreground-default",
  blocked:
    "creem-base:border-error-border-subtle creem-base:bg-error-surface-subtle creem-base:text-error-foreground-default",
} as const;

export const paymentRecoveryButtonClasses = {
  button:
    "creem-base:button-filled creem-base:disabled:cursor-not-allowed creem-base:disabled:opacity-60",
  error:
    "creem-base:label-s creem-base:mt-1 creem-base:text-error-foreground-muted",
} as const;
