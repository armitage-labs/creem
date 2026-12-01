import { useState, type ReactNode } from "react";
import { NumberInput } from "../primitives/NumberInput.js";
import { useSubscriptionItem } from "./subscriptionItemContext.js";
import {
  partClass,
  planCardActionsClass,
  planCardClasses,
} from "../../core/planCardClasses.js";
import { renderMarkdown } from "../../core/markdown.js";
import { resolveCtaLabel } from "../../core/planCard.js";

/** The card's top row, holding the title and the badge. */
export const SubscriptionItemHeader = ({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) => {
  const { unstyled, classes } = useSubscriptionItem();
  return (
    <div
      className={partClass(
        unstyled,
        planCardClasses.header,
        className ?? classes.header,
      )}
    >
      {children}
    </div>
  );
};

/** The plan title, from the catalog entry or the synced Creem product. */
export const SubscriptionItemTitle = ({
  className,
}: {
  className?: string;
}) => {
  const { plan, unstyled, classes } = useSubscriptionItem();
  return (
    <h3
      className={partClass(
        unstyled,
        planCardClasses.title,
        className ?? classes.title,
      )}
    >
      {plan.title ?? plan.planId}
    </h3>
  );
};

/**
 * The card's badge: the current plan (with the days left of a trial), a
 * scheduled plan, or a recommended one. Renders nothing for other plans.
 *
 * `label` or `children` replace its content and show it on every card; read
 * the state from `useSubscriptionItem().card.badge`.
 */
export const SubscriptionItemBadge = ({
  label,
  className,
  children,
}: {
  label?: string;
  className?: string;
  children?: ReactNode;
}) => {
  const { card, unstyled, classes } = useSubscriptionItem();
  const text = label ?? card.badge?.label ?? null;
  if (children == null && text == null) return null;
  return (
    <span
      className={partClass(
        unstyled,
        card.badge?.tone === "faded"
          ? planCardClasses.badge.faded
          : planCardClasses.badge.filled,
        className ?? classes.badge,
      )}
    >
      {children ?? text}
    </span>
  );
};

/**
 * The plan price for the selected cycle, split into its amount, its interval
 * and any text after it, so each can be styled on its own.
 */
export const SubscriptionItemPrice = ({
  className,
  mainClassName,
  suffixClassName,
  tailClassName,
}: {
  /** Class of the row holding the price. */
  className?: string;
  /** Class of the amount, such as `$30`, or of a label such as "Free". */
  mainClassName?: string;
  /** Class of the interval, such as `/mo`. */
  suffixClassName?: string;
  /** Class of the text after the interval. */
  tailClassName?: string;
}) => {
  const { card, unstyled, classes } = useSubscriptionItem();
  const price = card.price;
  if (!price) return null;
  return (
    <div
      className={partClass(
        unstyled,
        planCardClasses.price,
        className ?? classes.price?.root,
      )}
    >
      <span
        className={partClass(
          unstyled,
          planCardClasses.priceMain,
          mainClassName ?? classes.price?.main,
        )}
      >
        {price.main}
      </span>
      {price.suffix && (
        <span
          className={partClass(
            unstyled,
            planCardClasses.priceSuffix,
            suffixClassName ?? classes.price?.suffix,
          )}
        >
          {price.suffix}
        </span>
      )}
      {price.tail && (
        <span
          className={partClass(
            unstyled,
            planCardClasses.priceTail,
            tailClassName ?? classes.price?.tail,
          )}
        >
          {price.tail}
        </span>
      )}
    </div>
  );
};

/**
 * The unit price breakdown under the price of a unit-based plan the customer
 * has, such as `$10/mo × 3 units`.
 */
export const SubscriptionItemPriceCaption = ({
  className,
}: {
  className?: string;
}) => {
  const { card, unstyled, classes } = useSubscriptionItem();
  if (!card.priceCaption) return null;
  return (
    <p
      className={partClass(
        unstyled,
        planCardClasses.priceCaption,
        className ?? classes.priceCaption,
      )}
    >
      {card.priceCaption}
    </p>
  );
};

/**
 * The column under the price holding the unit picker, the call to action, the
 * cancel button and the trial caption. Its minimum height keeps these rows as
 * tall on every card of a grid, so the descriptions below line up.
 */
export const SubscriptionItemActions = ({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) => {
  const { card, unstyled, classes } = useSubscriptionItem();
  return (
    <div
      className={partClass(
        unstyled,
        planCardActionsClass(card),
        className ?? classes.actions,
      )}
    >
      {children}
    </div>
  );
};

/**
 * The card's call to action: checkout, a plan or interval switch, an app-owned
 * plan's activation, contact sales, or the scheduled plan's disabled button.
 * Renders nothing on the card the customer has, where `ItemCancel` and
 * `ItemUnitPicker` take over.
 */
export const SubscriptionItemCTA = ({
  className,
  checkoutLabel,
  switchLabel,
}: {
  /** Class of the button or link. */
  className?: string;
  /**
   * Label of a checkout or an activation, replacing the card's own. `null`
   * counts as none.
   */
  checkoutLabel?: string | null;
  /**
   * Label of a plan or interval switch, replacing the card's own. `null`
   * counts as none.
   */
  switchLabel?: string | null;
}) => {
  const ctx = useSubscriptionItem();
  const [pending, setPending] = useState(false);
  const action = ctx.card.action;
  const classFor = (defaults: string) =>
    partClass(ctx.unstyled, defaults, className ?? ctx.classes.cta);
  // Disabled while in flight, so a second press never opens a second checkout.
  // The button frees itself however the action ends, a synchronous throw
  // included; the failure itself still reaches the app.
  const run = async () => {
    const runAction = ctx.runAction;
    if (pending || !runAction) return;
    setPending(true);
    try {
      await runAction();
    } finally {
      setPending(false);
    }
  };

  const { label, name } = resolveCtaLabel({
    action,
    plan: ctx.plan,
    labels: ctx.labels,
    checkoutLabel,
    switchLabel,
  });

  switch (action?.kind) {
    case "scheduled":
      return (
        <button
          type="button"
          disabled
          className={classFor(planCardClasses.cta.scheduled)}
          aria-label={name}
        >
          {label}
        </button>
      );
    case "switch":
    case "checkout":
      return (
        <button
          type="button"
          className={classFor(
            ctx.isRecommended
              ? planCardClasses.cta.filled
              : planCardClasses.cta.faded,
          )}
          disabled={
            (action.kind === "switch"
              ? ctx.disableSwitch
              : ctx.disableCheckout) || pending
          }
          aria-busy={pending}
          aria-label={name}
          onClick={() => void run()}
        >
          {label}
        </button>
      );
    case "app-plan":
      return (
        <button
          type="button"
          className={classFor(planCardClasses.cta.appPlan)}
          disabled={ctx.disableSwitch}
          aria-label={name}
          onClick={() => void run()}
        >
          {label}
        </button>
      );
    case "contact":
      return action.href ? (
        <a
          href={action.href}
          className={classFor(planCardClasses.cta.contact)}
          aria-label={name}
        >
          {label}
        </a>
      ) : (
        <button
          type="button"
          className={classFor(planCardClasses.cta.contact)}
          aria-label={name}
          onClick={() => void run()}
        >
          {label}
        </button>
      );
    case "unconfigured":
      return (
        <span className={classFor(planCardClasses.cta.unconfigured)}>
          {label}
        </span>
      );
    default:
      return null;
  }
};

/**
 * The cancel button of the card the customer has. Opens the root's
 * confirmation dialog, and renders nothing on other cards, while cancellation
 * is unavailable, or while the change-units flow is open.
 */
export const SubscriptionCancel = ({
  className,
  label,
}: {
  className?: string;
  /** Cancel button label override. */
  label?: string;
}) => {
  const { onCancelSubscription, editingUnits, unstyled, labels, classes } =
    useSubscriptionItem();
  if (!onCancelSubscription || editingUnits) return null;
  return (
    <button
      type="button"
      className={partClass(
        unstyled,
        planCardClasses.cancel,
        className ?? classes.cancel,
      )}
      onClick={onCancelSubscription}
    >
      {label ?? labels.subscription.cancelSubscription}
    </button>
  );
};

/**
 * Quantity controls of a unit-based plan.
 *
 * On a card that checks out, it sets the quantity the checkout buys. On the
 * card the customer has, it opens the change-units flow, and the cancel button
 * waits while it is open. Renders nothing on other cards.
 */
export const SubscriptionUnitPicker = ({
  className,
  class: classProp,
  rowClassName,
  labelClassName,
  actionsClassName,
  secondaryClassName,
  primaryClassName,
  numberInputClassName,
  label,
  changeLabel,
  updateLabel,
  cancelLabel,
  detailed = false,
}: {
  className?: string;
  class?: string;
  rowClassName?: string;
  labelClassName?: string;
  actionsClassName?: string;
  secondaryClassName?: string;
  primaryClassName?: string;
  numberInputClassName?: string;
  label?: string;
  changeLabel?: string;
  updateLabel?: string;
  cancelLabel?: string;
  /**
   * On the card the customer has, also show the subscribed quantity: above
   * the change button, or alone when unit changes are unavailable.
   */
  detailed?: boolean;
}) => {
  const ctx = useSubscriptionItem();
  const [draftUnits, setDraftUnits] = useState(1);
  const classes = planCardClasses.unitPicker;
  const rootClasses = ctx.classes.unitPicker;
  const cls = (defaults: string, own: string | undefined) =>
    partClass(ctx.unstyled, defaults, own);
  const outerClassName = cls(
    classes.root,
    className ?? classProp ?? rootClasses?.root,
  );
  const rowClass = cls(classes.row, rowClassName ?? rootClasses?.row);
  const labelClass = cls(classes.label, labelClassName ?? rootClasses?.label);
  const resolvedLabel = label ?? ctx.labels.subscription.units;
  const currentUnits = ctx.subscribedUnits ?? ctx.checkoutUnits;

  const quantityRow = (
    <div className={rowClass}>
      <span className={labelClass}>{resolvedLabel}</span>
      <span>{currentUnits}</span>
    </div>
  );
  const stepper = (value: number, onChange: (next: number) => void) => (
    <div className={rowClass}>
      <span className={labelClass}>{resolvedLabel}</span>
      <NumberInput
        value={value}
        min={1}
        compact
        disabled={ctx.disableUnits}
        unstyled={ctx.unstyled}
        className={numberInputClassName ?? rootClasses?.numberInput}
        decreaseLabel={ctx.labels.accessibility.decreaseValue}
        increaseLabel={ctx.labels.accessibility.increaseValue}
        onValueChange={onChange}
      />
    </div>
  );

  if (ctx.card.showUnitCheckoutControls) {
    return (
      <div className={outerClassName}>
        {stepper(ctx.checkoutUnits, ctx.setCheckoutUnits)}
      </div>
    );
  }
  if (!ctx.card.showUnitChange) return null;
  if (!ctx.onUpdateUnits) {
    return detailed ? (
      <div className={outerClassName}>{quantityRow}</div>
    ) : null;
  }
  if (!ctx.editingUnits) {
    return (
      <div className={outerClassName}>
        {detailed && quantityRow}
        <button
          type="button"
          className={cls(
            classes.secondary,
            secondaryClassName ?? rootClasses?.secondary,
          )}
          disabled={ctx.disableUnits}
          onClick={() => {
            setDraftUnits(currentUnits);
            ctx.setEditingUnits(true);
          }}
        >
          {changeLabel ?? ctx.labels.subscription.changeUnits}
        </button>
      </div>
    );
  }
  const unitsChanged =
    ctx.subscribedUnits != null && draftUnits !== ctx.subscribedUnits;
  return (
    <div className={outerClassName}>
      {stepper(draftUnits, (next) => {
        if (next > 0) setDraftUnits(next);
      })}
      <div
        className={cls(
          classes.actions,
          actionsClassName ?? rootClasses?.actions,
        )}
      >
        <button
          type="button"
          className={cls(
            classes.secondary,
            secondaryClassName ?? rootClasses?.secondary,
          )}
          onClick={() => ctx.setEditingUnits(false)}
        >
          {cancelLabel ?? ctx.labels.common.cancel}
        </button>
        <button
          type="button"
          className={cls(
            classes.primary,
            primaryClassName ?? rootClasses?.primary,
          )}
          disabled={ctx.disableUnits || !unitsChanged}
          onClick={() => void ctx.onUpdateUnits?.(draftUnits)}
        >
          {updateLabel ?? ctx.labels.subscription.update}
        </button>
      </div>
    </div>
  );
};

/**
 * The trial offer under the call to action, such as "14 days free". On a card
 * without a trial it keeps an empty row while a sibling card has one, so the
 * cards of a grid stay aligned.
 */
export const SubscriptionItemTrialCaption = ({
  className,
}: {
  className?: string;
}) => {
  const { card, unstyled, classes } = useSubscriptionItem();
  const resolvedClassName = partClass(
    unstyled,
    planCardClasses.trialCaption,
    className ?? classes.trialCaption,
  );
  // `data-part` lets `ItemActions` reserve this row only where it is placed.
  if (card.trialCaption) {
    return (
      <p data-part="trial-caption" className={resolvedClassName}>
        {card.trialCaption}
      </p>
    );
  }
  if (!card.reserveTrialCaption) return null;
  // A non-breaking space keeps the row height identical to a captioned card.
  return (
    <p
      data-part="trial-caption"
      aria-hidden="true"
      className={resolvedClassName}
    >
      {" "}
    </p>
  );
};

/** The plan description, rendered from Markdown. */
export const SubscriptionItemDescription = ({
  className,
}: {
  className?: string;
}) => {
  const { plan, unstyled, classes } = useSubscriptionItem();
  const html = renderMarkdown(plan.description);
  if (!html) return null;
  return (
    <div
      className={partClass(
        unstyled,
        planCardClasses.description,
        className ?? classes.description,
      )}
      // Merchant-authored Markdown from Creem, sanitized by renderMarkdown.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

/**
 * The default parts of a plan card. A composed card lists the same parts, so
 * this is also the reference for composing one.
 */
export const SubscriptionItemDefault = () => (
  <>
    <SubscriptionItemHeader>
      <SubscriptionItemTitle />
      <SubscriptionItemBadge />
    </SubscriptionItemHeader>
    <SubscriptionItemPrice />
    <SubscriptionItemPriceCaption />
    <SubscriptionItemActions>
      <SubscriptionUnitPicker />
      <SubscriptionItemCTA />
      <SubscriptionCancel />
      <SubscriptionItemTrialCaption />
    </SubscriptionItemActions>
    <SubscriptionItemDescription />
  </>
);
