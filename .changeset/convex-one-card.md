---
"@creem_io/convex": minor
---

One pricing card, built from its parts. The single-choice layout from 0.7.0 is removed.

**Removed:** the `layout` prop of `<Subscription.Root>` (remove `layout="cards"` too; `layout="choice"` has no replacement prop), the `PlanChoice` primitive (React and Svelte) with React's `PlanChoiceProps`, and the optional labels `subscription.continueToCheckout` and `subscription.choosePlan`. A label object that still sets those two no longer type-checks; delete them. To offer a purchase-only choice, keep `<Subscription.Root entityId>`, which renders the cards and starts only new checkouts, and compose the cards as below.

**A named entity's purchases.** A `Subscription.Root` with `entityId` never starts a second subscription to its plans: while the entity has an active subscription to one of them, the others are plan switches, which a purchase-only root doesn't offer. The single-choice layout allowed that second subscription; the cards don't. A checkout saved before sign-in follows the same rule, judged once the root's `Subscription.Item`s have registered their plans: it resumes only when a plan the root shows, after its group and plan filters, sells the saved product, and it is dropped while the entity has an active subscription to one of the root's plans; subscriptions to plans outside the root don't block it. A root that shows no plan with the product, for example because the selected group hides it, leaves the intent for a root that shows it; before, an unsubscribed entity's intent resumed there. Like a click, a resumed checkout goes out only while `permissions.canCheckout` allows it.

**The default card is `Subscription.Item` rendering its parts.** With children, an item renders them in the same card frame and with the same state, so a card composed of the default parts renders the same markup as the default card:

```svelte
<Subscription.Item planId="pro">
  <Subscription.ItemHeader>
    <Subscription.ItemTitle />
    <Subscription.ItemBadge />
  </Subscription.ItemHeader>
  <Subscription.ItemPrice />
  <Subscription.ItemPriceCaption />
  <Subscription.ItemActions>
    <Subscription.ItemUnitPicker />
    <Subscription.ItemCTA />
    <Subscription.ItemCancel />
    <Subscription.ItemTrialCaption />
  </Subscription.ItemActions>
  <Subscription.ItemDescription />
</Subscription.Item>
```

Reorder the parts, leave some out, or put your own markup between them. To recompose every card and keep the default section around them (interval selector, paid and trial grids, columns, alignment), give the root an item snippet: `{#snippet item(plan)}` in Svelte, `renderItem={(plan) => …}` in React. A section whose item snippet lists the default parts renders the same markup as the default section. Every built-in class of the card, its parts, the grid and the selectors sits in the `creem-base:` variant, so your `class`/`className` always wins, and `<Subscription.Root unstyled>` leaves only your classes on all of them.

- New parts: `ItemHeader` (title and badge row), `ItemActions` (the column under the price, which keeps the action and trial rows as tall on every card of a grid) and `ItemTrialCaption` ("14 days free", or an empty row while a sibling card offers a trial).
- Renamed: `Subscription.UnitPicker` is `Subscription.ItemUnitPicker` and `Subscription.Cancel` is `Subscription.ItemCancel`. The old names still work and are deprecated.
- New types: `SubscriptionItemContextValue` from the React and Svelte entry points; `PlanCardState`, `PlanCardBadge`, `PlanCardPrice`, `PlanCardAction` and `PlanCardPartClasses` from `@creem_io/convex/core` and the React and Svelte entry points; and React's `PricingCardProps`. The item context's new `card` field holds the resolved state the parts render, and `runAction` runs the card's call to action, for a part of your own.
- `PricingCard` takes `children` (its parts) and `unstyled`; `PricingSection` takes `item`/`renderItem` and `unstyled`; `NumberInput` takes `unstyled`, and in Svelte the field shows the clamped value when you type one outside its range, as in React.
- `Subscription.Grid` lays out composed items like the default section: its gap is now the section's (`gap-1`, it was `gap-4`), `"auto"` columns narrow and widen with the root's plans as the section's do, and the new `trials` prop makes it the section's trial-plan grid (one column, below). Each grid keeps its own trial caption row: a trial plan no longer makes every paid card reserve one. With children and `intervalSelector="auto"`, the root keeps the same space under the interval selector as the default section.

**Changing a few classes without composing.** `<Subscription.Root>` takes one object of classes keyed by part and inner element: `classes` in Svelte, `classNames` in React, typed as `PlanCardPartClasses` (from `@creem_io/convex/core`, `/react` or `/svelte`). For example, `{ price: { suffix: "text-violet-600" }, badge: "bg-violet-600 text-white" }`. It reaches every card of the root, the parts of a composed card included. Each class lands after the part's defaults, and `unstyled` strips only the defaults. A part's own class prop for the same element replaces the root's class. Reach for it first to change a few classes; compose the cards to change their structure. `PricingCard` and `PricingSection` take it too.

**A failed action's message.** When a checkout, plan switch or activation, unit update, cancellation or resume fails, `Subscription.Root`:

- shows its message with `role="alert"` and scrolls it into view (`block: "nearest"`), so a phone that scrolled down to the card's button sees it;
- picks the text from `labels.subscription.errors[code]` for a `ConvexError` with that `code`, then the new `labels.subscription.entityChanged` for an action refused because the billing entity changed, then the error's message, then the action's own label;
- uses the new `labels.subscription.activateFailed` ("Activation failed") for a failed app-owned plan activation, which used to show `switchFailed`. The three labels are optional;
- styles the box with the error colour roles, dark mode included, in `creem-base:`. The root's `classes`/`classNames` take an `actionError` key for it, and `unstyled` drops its defaults.

In Svelte, the root's message for a billing model that failed to load uses the same defaults, `actionError` key and labels, with `billingModelFailed` last. `Product.Root`, `BillingPortal`, `PaymentRecoveryButton`, `BillingHistory` and `Credits` read `errors[code]` and `entityChanged` too before falling back to their own label, so an `entity-changed` refusal is translated everywhere. Their error messages have `role="alert"` and use the error colour roles in `creem-base:` instead of a fixed red. `Credits.Error` keeps its class prop, which replaces its defaults as before.

A plan-change or activation guard (`onBeforePlanChange`, `onBeforePlanActivation`) that throws shows its error the same way, with `switchFailed` or `activateFailed` last, instead of an unhandled rejection. `labels.subscription.errors` is read for its own string entries only, so a code such as `constructor` falls back to the message. `errors["shared-customer"]` replaces `portal.sharedCustomer` in `BillingPortal` and `PaymentRecoveryButton`, which stays the default. `Credits.Error` has `role="alert"` and its defaults in `creem-base:`; a class you pass still replaces them.

The cancel and plan-change confirmations and the scheduled-change banner drop their built-in classes under `unstyled` too, and `ScheduledChangeBanner` takes `unstyled`.

`getBillingErrorMessage` from `@creem_io/convex/core` resolves a message the same way for an app's own UI. It takes an optional fourth argument, the widget's own labels by code.

**Behaviour changes for composed cards.** The parts now show exactly what the default card shows:

- A composed `Subscription.Item` renders inside the card frame (rounded surface, padding, a border on a recommended plan). Its `class` styles the frame and wins over those defaults; under `unstyled` the frame keeps only your class, as before.
- `ItemPrice` renders the amount, interval and trailing text as three spans. Its `class` styles the row; style the amount with `mainClass` (React: `mainClassName`), the interval with `suffixClass` and the rest with `tailClass`. A `class` that set the amount's font, such as `display-s`, moves to `mainClass` in a styled root.
- `ItemCTA` uses the card's labels ("Subscribe", "Start free trial", "Buy now", "Switch interval", "Get started"), offers contact sales and the scheduled plan's disabled button, and renders nothing on the subscribed card, where it used to render a disabled "Current plan" button; `activeLabel` is removed. `checkoutLabel` now also names an app-owned plan's activation.
- `ItemBadge` shows "Current plan" (it showed "Current"), a trial's days left, and "Scheduled" on a pending switch's target.
- `ItemDescription` renders Markdown, as the default card does.
- `ItemCancel` renders only on the card of the subscribed product, and steps aside while the change-units flow is open.
- `ItemUnitPicker` renders where the default card shows unit controls, and follows the root's `showUnitPicker` as the default card does, so a composed item shows it only with `showUnitPicker` set. On the subscribed card without unit updates it shows the quantity only with `detailed`.
- A card's action runs only through its own handler and permission, from `ItemCTA` and from a part of your own calling the item context's `runAction` alike. A switch card without a switch handler (the API has no `subscriptions.update` or `plans.activate`, or `permissions.canChangeSubscription` is `false`) shows no call to action, where it used to show a "Switch plan" button that started a new checkout; an app-owned plan never falls back to a checkout either. With `permissions.canCheckout: false`, `runAction` and `onCheckout` run no checkout. A switch needs `subscriptions.update` and an app-owned plan's activation `plans.activate`; a card offers neither without its function. A quantity a part sets with `setCheckoutUnits` is what the card's checkout buys, also while the built-in unit picker is hidden and when the part starts the checkout in the same click; without one, the root's `units` apply. Each failure shows as a new message, so an identical second failure is announced and scrolled into view again. With `renderItem`, a `null` result renders an empty card frame, as an empty Svelte snippet does.
- The parts' default look is the card's, instead of the earlier zinc and blue utilities.

**Defaults below every app style.** `@creem_io/convex/styles` now defines every `creem-base:` class the widgets render in Tailwind's top-level `base` cascade layer (generated as `src/creem-base.css`), along with `.creem-prose`. Before, Tailwind emitted them as a `creem-base` variant inside `@layer utilities`, where they beat an app's `@layer components` classes. Now an app's components, utilities and unlayered CSS all win over them. The `creem-base` custom variant is gone; the class names in the markup are unchanged. The file is plain CSS: each theme variable it reads carries the default value as its fallback dark mode uses `@variant dark` and breakpoints their variants (`@variant md`), so the app's dark variant and breakpoints apply and the stylesheet builds, and the cards look the same, in an app that resets Tailwind's palette or scales (`--color-*: initial`, for example). A rule that depends on a child (`:has()`) is wrapped in `:where()`, so it is no more specific than the class alone.

**Theme tokens, documented.** The widgets' colour roles, typefaces, weights and radii are CSS variables that `@creem_io/convex/styles` defines on `:root`, and from 0.8.0 they are public: `--et-color-<role>` with its `-dark` twin (the neutral `surface-*`, `border-*` and `foreground-*` roles, the same roles except `surface-backdrop`, prefixed `primary-`, `success-`, `warning-` and `error-`, and `focus-ring`), `--et-typeface-brand`/`--et-typeface-plain`, `--et-font-weight-brand`/`--et-font-weight-plain` and `--et-radius-s`, `-m`, `-l`, `-xl` and `-full`. Setting them on `:root` after the import is the lightest way to restyle the cards; dark mode reads the `-dark` twins, so set both to change a colour in both modes. The docs now list four ways to restyle, lightest first: theme tokens, root classes, part classes or composition, and `unstyled`. The other `--et-*` variables stay internal.

**Recommended badge in dark mode.** The text on the filled primary badge ("Recommended") measured 4.39:1 against its dark fill, below the 4.5:1 WCAG AA asks of its size. `--et-color-primary-foreground-on-filled-dark` is now `oklch(0.21 0.1035 267.86)`, which gives 4.7:1; the fill and light mode are unchanged.

**Call to action names.** Every default card's call to action had the same accessible name ("Subscribe", or the switch or trial label), so a screen reader moving between the cards' buttons heard it once per plan and couldn't tell them apart. The card's own label is now named with the plan's title, such as "Subscribe, Pro", through `aria-label`; the visible label is unchanged. The new optional `labels.subscription.actionForPlan(action, plan)` sets the wording for another language; a wording that leaves out the visible label falls back to the default, so the name always contains it (WCAG 2.5.3). A label the app passes (`checkoutLabel`, `switchLabel`) stays the button's whole name, and `null` counts as no label.

**Markdown descriptions in dark mode.** The plan descriptions' Markdown (blockquotes, table borders, inline code) switched to dark colours on the device's colour scheme, while every other default follows the app's `dark` variant. An app in class-based dark mode on a light-mode device showed near-black quotes on a dark card. They now follow the app's `dark` variant too, and a focused link in a description shows the focus ring.

**Keyboard focus.** The interval and group selectors' segments, the inputs and the icon buttons showed keyboard focus as a 2 px ring in the resting border's grey, 1.35:1 against the light card and 2.35:1 against the dark one, below the 3:1 WCAG 2.2 asks. The buttons (call to action, cancel, unit picker and confirmations) had no focus style of their own. Every interactive part now shows focus as a 2 px outline, offset 2 px, in the new `--et-color-focus-ring` token (with its `-dark` twin), which defaults to the primary role's `foreground-on-tonal`: at least 4:1 in light and 6.4:1 in dark against the card, the unit row and the selector track, and at least 3.5:1 against the resting border.

**CSS aimed at the card's classes.** The card's built-in classes are now `creem-base:` classes, for example `creem-base:text-foreground-placeholder` where the price's interval had `text-foreground-placeholder`. A stylesheet that selected the old class names no longer matches. Set the classes on the root's `classes`/`classNames` instead, which needs no composing, or pass them to the part; either way they win over the defaults. The part props are: the card frame through `Subscription.Item`'s `class`/`className`; the title, badge, unit breakdown, call to action, cancel button, trial caption and description through their part's `class`/`className`; the price's amount, interval and trailing text through `ItemPrice`'s `mainClass`, `suffixClass` and `tailClass` (`mainClassName`, `suffixClassName`, `tailClassName` in React); the unit picker's elements through `ItemUnitPicker`'s `rowClass`, `labelClass`, `actionsClass`, `secondaryClass`, `primaryClass` and `numberInputClass`; the grid through `Subscription.Grid`'s `class`/`className`.
