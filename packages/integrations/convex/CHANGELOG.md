# Changelog

## 0.8.2

### Patch Changes

- 1a98dfe: Apply `discountCode` when creating a checkout.
  `creem.checkouts.create` and the generated `checkouts.create` accepted the
  code but never sent it to Creem, so customers reached the checkout without the
  discount.
- a22ff35: A full refund of a one-time order now marks the stored order
  `refunded`, so its product no longer counts as owned and can be bought again.
  Partial refunds leave the order as it is.
- Updated dependencies [4a58a8c]
- Updated dependencies [0d9c0aa]
  - creem@2.8.0

## 0.8.1

### Patch Changes

- f916c94: Refunds of a purchase paid in another currency than the product price
  take back the right number of credits again. Since December 16, 2026 the API
  reports the order's `amount_paid` in the product's currency, while the refund
  stays in the currency the buyer was charged in. The component compared the
  two, so a partial refund could take back all credits and a full refund could
  take back none. It now compares the refund with the transaction, which is in
  the same currency.

  This affects products with a `creditGrant` whose `refundBehavior` is
  `"revoke_on_full_refund"` (the default) or `"prorate"`. Check the credits of
  customers who got a refund for such a purchase since then.

- Updated dependencies [f916c94]
  - creem@2.5.0

## 0.8.0

### Minor Changes

- 2cdfdd6: **The cards start on the current subscription's cycle.** A
  `Subscription.Root` without a `defaultCycle` now starts on the billing cycle
  of the customer's current subscription to one of its plans, so a yearly
  subscriber opens on the yearly cycle with their plan's card marked current;
  before, every root started on `every-month`. Without a subscription, or when
  the visible plans don't offer its cycle, the cards still start on
  `every-month`. The subscription loads after the first render, so the cycle
  switches when it arrives, but only until the customer picks a cycle: their
  pick stays. Without a `defaultCycle`, a group change doesn't count as a pick:
  a group without the subscription's cycle shows one it offers, and the group
  you came from shows the subscription's cycle again when you go back.
  `onCycleChange` reports the customer's picks and, when the customer picks a
  group in a group selector, the cycle that group would show, including that
  return; with a controlled `group`, your app may still decline the group after
  the callback. A switch when the subscription loads, or a group change made
  only through the `group` prop, is not reported. A root with a `defaultCycle`
  handles group changes as before. The order is the controlled `cycle`, then the
  customer's pick, then `defaultCycle` (the root's, then the provider's), then
  the subscription's cycle, then `every-month`. An explicit `defaultCycle` still
  wins over the subscription.

  `createCreemReact` and `createCreemSvelte` no longer fill in
  `defaultCycle: "every-month"` when you don't pass one: spread onto the
  provider, that value counted as an explicit default and kept the cards off the
  subscription's cycle. `binding.defaultCycle` is now an optional key, present
  only when you pass one, so `<CreemConvexProvider {...billing}>` still
  type-checks under `exactOptionalPropertyTypes`. Code that reads it and needs a
  value can use `binding.defaultCycle ?? "every-month"`. Remove
  `defaultCycle: "every-month"` from your binding to get the new start, or keep
  it to always start on the monthly cycle.

- 2cdfdd6: One pricing card, built from its parts. The single-choice layout from
  0.7.0 is removed.

  **Removed:** the `layout` prop of `<Subscription.Root>` (remove
  `layout="cards"` too; `layout="choice"` has no replacement prop), the
  `PlanChoice` primitive (React and Svelte) with React's `PlanChoiceProps`, and
  the optional labels `subscription.continueToCheckout` and
  `subscription.choosePlan`. A label object that still sets those two no longer
  type-checks; delete them. To offer a purchase-only choice, keep
  `<Subscription.Root entityId>`, which renders the cards and starts only new
  checkouts, and compose the cards as below.

  **A named entity's purchases.** A `Subscription.Root` with `entityId` never
  starts a second subscription to its plans: while the entity has an active
  subscription to one of them, the others are plan switches, which a
  purchase-only root doesn't offer. The single-choice layout allowed that second
  subscription; the cards don't. A checkout saved before sign-in follows the
  same rule, judged once the root's `Subscription.Item`s have registered their
  plans: it resumes only when a plan the root shows, after its group and plan
  filters, sells the saved product, and it is dropped while the entity has an
  active subscription to one of the root's plans; subscriptions to plans outside
  the root don't block it. A root that shows no plan with the product, for
  example because the selected group hides it, leaves the intent for a root that
  shows it; before, an unsubscribed entity's intent resumed there. Like a click,
  a resumed checkout goes out only while `permissions.canCheckout` allows it.

  **The default card is `Subscription.Item` rendering its parts.** With
  children, an item renders them in the same card frame and with the same state,
  so a card composed of the default parts renders the same markup as the default
  card:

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

  Reorder the parts, leave some out, or put your own markup between them. To
  recompose every card and keep the default section around them (interval
  selector, paid and trial grids, columns, alignment), give the root an item
  snippet: `{#snippet item(plan)}` in Svelte, `renderItem={(plan) => …}` in
  React. A section whose item snippet lists the default parts renders the same
  markup as the default section. Every built-in class of the card, its parts,
  the grid and the selectors sits in the `creem-base:` variant, so your
  `class`/`className` always wins, and `<Subscription.Root unstyled>` leaves
  only your classes on all of them.
  - New parts: `ItemHeader` (title and badge row), `ItemActions` (the column
    under the price, which keeps the action and trial rows as tall on every card
    of a grid) and `ItemTrialCaption` ("14 days free", or an empty row while a
    sibling card offers a trial).
  - Renamed: `Subscription.UnitPicker` is `Subscription.ItemUnitPicker` and
    `Subscription.Cancel` is `Subscription.ItemCancel`. The old names still work
    and are deprecated.
  - New types: `SubscriptionItemContextValue` from the React and Svelte entry
    points; `PlanCardState`, `PlanCardBadge`, `PlanCardPrice`, `PlanCardAction`
    and `PlanCardPartClasses` from `@creem_io/convex/core` and the React and
    Svelte entry points; and React's `PricingCardProps`. The item context's new
    `card` field holds the resolved state the parts render, and `runAction` runs
    the card's call to action, for a part of your own.
  - `PricingCard` takes `children` (its parts) and `unstyled`; `PricingSection`
    takes `item`/`renderItem` and `unstyled`; `NumberInput` takes `unstyled`,
    and in Svelte the field shows the clamped value when you type one outside
    its range, as in React.
  - `Subscription.Grid` lays out composed items like the default section: its
    gap is now the section's (`gap-1`, it was `gap-4`), `"auto"` columns narrow
    and widen with the root's plans as the section's do, and the new `trials`
    prop makes it the section's trial-plan grid (one column, below). Each grid
    keeps its own trial caption row: a trial plan no longer makes every paid
    card reserve one. With children and `intervalSelector="auto"`, the root
    keeps the same space under the interval selector as the default section.

  **Changing a few classes without composing.** `<Subscription.Root>` takes one
  object of classes keyed by part and inner element: `classes` in Svelte,
  `classNames` in React, typed as `PlanCardPartClasses` (from
  `@creem_io/convex/core`, `/react` or `/svelte`). For example,
  `{ price: { suffix: "text-violet-600" }, badge: "bg-violet-600 text-white" }`.
  It reaches every card of the root, the parts of a composed card included. Each
  class lands after the part's defaults, and `unstyled` strips only the
  defaults. A part's own class prop for the same element replaces the root's
  class. Reach for it first to change a few classes; compose the cards to change
  their structure. `PricingCard` and `PricingSection` take it too.

  **A failed action's message.** When a checkout, plan switch or activation,
  unit update, cancellation or resume fails, `Subscription.Root`:
  - shows its message with `role="alert"` and scrolls it into view
    (`block: "nearest"`), so a phone that scrolled down to the card's button
    sees it;
  - picks the text from `labels.subscription.errors[code]` for a `ConvexError`
    with that `code`, then the new `labels.subscription.entityChanged` for an
    action refused because the billing entity changed, then the error's message,
    then the action's own label;
  - uses the new `labels.subscription.activateFailed` ("Activation failed") for
    a failed app-owned plan activation, which used to show `switchFailed`. The
    three labels are optional;
  - styles the box with the error colour roles, dark mode included, in
    `creem-base:`. The root's `classes`/`classNames` take an `actionError` key
    for it, and `unstyled` drops its defaults.

  In Svelte, the root's message for a billing model that failed to load uses the
  same defaults, `actionError` key and labels, with `billingModelFailed` last.
  `Product.Root`, `BillingPortal`, `PaymentRecoveryButton`, `BillingHistory` and
  `Credits` read `errors[code]` and `entityChanged` too before falling back to
  their own label, so an `entity-changed` refusal is translated everywhere.
  Their error messages have `role="alert"` and use the error colour roles in
  `creem-base:` instead of a fixed red. `Credits.Error` keeps its class prop,
  which replaces its defaults as before.

  A plan-change or activation guard (`onBeforePlanChange`,
  `onBeforePlanActivation`) that throws shows its error the same way, with
  `switchFailed` or `activateFailed` last, instead of an unhandled rejection.
  `labels.subscription.errors` is read for its own string entries only, so a
  code such as `constructor` falls back to the message.
  `errors["shared-customer"]` replaces `portal.sharedCustomer` in
  `BillingPortal` and `PaymentRecoveryButton`, which stays the default.
  `Credits.Error` has `role="alert"` and its defaults in `creem-base:`; a class
  you pass still replaces them.

  The cancel and plan-change confirmations and the scheduled-change banner drop
  their built-in classes under `unstyled` too, and `ScheduledChangeBanner` takes
  `unstyled`.

  `getBillingErrorMessage` from `@creem_io/convex/core` resolves a message the
  same way for an app's own UI. It takes an optional fourth argument, the
  widget's own labels by code.

  **Behaviour changes for composed cards.** The parts now show exactly what the
  default card shows:
  - A composed `Subscription.Item` renders inside the card frame (rounded
    surface, padding, a border on a recommended plan). Its `class` styles the
    frame and wins over those defaults; under `unstyled` the frame keeps only
    your class, as before.
  - `ItemPrice` renders the amount, interval and trailing text as three spans.
    Its `class` styles the row; style the amount with `mainClass` (React:
    `mainClassName`), the interval with `suffixClass` and the rest with
    `tailClass`. A `class` that set the amount's font, such as `display-s`,
    moves to `mainClass` in a styled root.
  - `ItemCTA` uses the card's labels ("Subscribe", "Start free trial", "Buy
    now", "Switch interval", "Get started"), offers contact sales and the
    scheduled plan's disabled button, and renders nothing on the subscribed
    card, where it used to render a disabled "Current plan" button;
    `activeLabel` is removed. `checkoutLabel` now also names an app-owned plan's
    activation.
  - `ItemBadge` shows "Current plan" (it showed "Current"), a trial's days left,
    and "Scheduled" on a pending switch's target.
  - `ItemDescription` renders Markdown, as the default card does.
  - `ItemCancel` renders only on the card of the subscribed product, and steps
    aside while the change-units flow is open.
  - `ItemUnitPicker` renders where the default card shows unit controls, and
    follows the root's `showUnitPicker` as the default card does, so a composed
    item shows it only with `showUnitPicker` set. On the subscribed card without
    unit updates it shows the quantity only with `detailed`.
  - A card's action runs only through its own handler and permission, from
    `ItemCTA` and from a part of your own calling the item context's `runAction`
    alike. A switch card without a switch handler (the API has no
    `subscriptions.update` or `plans.activate`, or
    `permissions.canChangeSubscription` is `false`) shows no call to action,
    where it used to show a "Switch plan" button that started a new checkout; an
    app-owned plan never falls back to a checkout either. With
    `permissions.canCheckout: false`, `runAction` and `onCheckout` run no
    checkout. A switch needs `subscriptions.update` and an app-owned plan's
    activation `plans.activate`; a card offers neither without its function. A
    quantity a part sets with `setCheckoutUnits` is what the card's checkout
    buys, also while the built-in unit picker is hidden and when the part starts
    the checkout in the same click; without one, the root's `units` apply. Each
    failure shows as a new message, so an identical second failure is announced
    and scrolled into view again. With `renderItem`, a `null` result renders an
    empty card frame, as an empty Svelte snippet does.
  - The parts' default look is the card's, instead of the earlier zinc and blue
    utilities.

  **Defaults below every app style.** `@creem_io/convex/styles` now defines
  every `creem-base:` class the widgets render in Tailwind's top-level `base`
  cascade layer (generated as `src/creem-base.css`), along with `.creem-prose`.
  Before, Tailwind emitted them as a `creem-base` variant inside
  `@layer utilities`, where they beat an app's `@layer components` classes. Now
  an app's components, utilities and unlayered CSS all win over them. The
  `creem-base` custom variant is gone; the class names in the markup are
  unchanged. The file is plain CSS: each theme variable it reads carries the
  default value as its fallback dark mode uses `@variant dark` and breakpoints
  their variants (`@variant md`), so the app's dark variant and breakpoints
  apply and the stylesheet builds, and the cards look the same, in an app that
  resets Tailwind's palette or scales (`--color-*: initial`, for example). A
  rule that depends on a child (`:has()`) is wrapped in `:where()`, so it is no
  more specific than the class alone.

  **Theme tokens, documented.** The widgets' colour roles, typefaces, weights
  and radii are CSS variables that `@creem_io/convex/styles` defines on `:root`,
  and from 0.8.0 they are public: `--et-color-<role>` with its `-dark` twin (the
  neutral `surface-*`, `border-*` and `foreground-*` roles, the same roles
  except `surface-backdrop`, prefixed `primary-`, `success-`, `warning-` and
  `error-`, and `focus-ring`), `--et-typeface-brand`/`--et-typeface-plain`,
  `--et-font-weight-brand`/`--et-font-weight-plain` `--et-radius-s`, `-m`, `-l`,
  `-xl` and `-full`, and `--et-focus-ring-width`. Setting them on `:root` after
  the import is the lightest way to restyle the cards; dark mode reads the
  `-dark` twins, so set both to change a colour in both modes. The docs now list
  four ways to restyle, lightest first: theme tokens, root classes, part classes
  or composition, and `unstyled`. The other `--et-*` variables stay internal.

  **Recommended badge in dark mode.** The text on the filled primary badge
  ("Recommended") measured 4.39:1 against its dark fill, below the 4.5:1 WCAG AA
  asks of its size. `--et-color-primary-foreground-on-filled-dark` is now
  `oklch(0.21 0.1035 267.86)`, which gives 4.7:1; the fill and light mode are
  unchanged.

  **Call to action names.** Every default card's call to action had the same
  accessible name ("Subscribe", or the switch or trial label), so a screen
  reader moving between the cards' buttons heard it once per plan and couldn't
  tell them apart. The card's own label is now named `<label>, <plan title>`,
  such as "Subscribe, Pro", through `aria-label`; the visible label is unchanged
  and starts the name (WCAG 2.5.3). A label the app passes (`checkoutLabel`,
  `switchLabel`) stays the button's whole name, which is how an app sets other
  wording, and `null` counts as no label, in the prop types as at runtime.

  **Markdown descriptions in dark mode.** The plan descriptions' Markdown
  (blockquotes, table borders, inline code) switched to dark colours on the
  device's colour scheme, while every other default follows the app's `dark`
  variant. An app in class-based dark mode on a light-mode device showed
  near-black quotes on a dark card. They now follow the app's `dark` variant
  too, their colours are colour roles (`foreground-muted` and `border-default`
  for quotes, `border-subtle` for table borders, `surface-elevated` for code), a
  focused link in a description shows the focus ring, and a hovered link
  thickens its underline instead of fading, so it keeps its contrast in a quote.

  **Discount badge and loading text.** The interval selector's discount badge
  (`cycleBadges`) used Tailwind's blue palette and the root's loading text its
  zinc palette, so the theme tokens didn't reach them. The badge now uses the
  primary role (`surface-inverse` with `foreground-on-inverse-primary`, and
  `surface-elevated` with `foreground-default` in dark mode), close to its
  former navy, and its corners `--et-radius-full`. The loading text, which sits
  on the app's page rather than a card, now takes the page's text colour. The
  subscription widgets now read no Tailwind palette colour; the cards of
  `Product.Root`'s default `legacy` look and `CheckoutSuccessSummary` still do.

  **Card state attributes.** The default card frame now carries its state as
  data attributes: `data-recommended`, `data-current`, `data-trial` (the
  customer's plan is in its trial: a trialing subscription or an active
  app-owned trial plan) and `data-scheduled` (a pending switch's target). They
  are the supported way to style a card by state, for example
  `[data-recommended]` in CSS or `data-recommended:ring-2` in the root's
  `classes.card` (Svelte) or `classNames.card` (React), instead of selecting the
  package's own class names. They combine and stay under `unstyled`.

  **Keyboard focus.** The interval and group selectors' segments, the inputs and
  the icon buttons showed keyboard focus as a 2 px ring in the resting border's
  grey, 1.35:1 against the light card and 2.35:1 against the dark one, below the
  3:1 WCAG 2.2 asks. The buttons (call to action, cancel, unit picker and
  confirmations) had no focus style of their own. Every interactive part now
  shows focus as a 2 px outline, offset 2 px (none on the selectors' segments,
  so the ring stays inside their track), in the new `--et-color-focus-ring`
  token (with its `-dark` twin), which defaults to the primary role's
  `foreground-on-tonal`, at the width of the new `--et-focus-ring-width` token
  (2 px). The colour reaches at least 4:1 in light and 6.4:1 in dark against the
  card, the unit row and the selector track, and at least 3.5:1 against the
  resting border.

  **CSS aimed at the card's classes.** The card's built-in classes are now
  `creem-base:` classes, for example `creem-base:text-foreground-placeholder`
  where the price's interval had `text-foreground-placeholder`. A stylesheet
  that selected the old class names no longer matches. Set the classes on the
  root's `classes`/`classNames` instead, which needs no composing, or pass them
  to the part; either way they win over the defaults. The part props are: the
  card frame through `Subscription.Item`'s `class`/`className`; the title,
  badge, unit breakdown, call to action, cancel button, trial caption and
  description through their part's `class`/`className`; the price's amount,
  interval and trailing text through `ItemPrice`'s `mainClass`, `suffixClass`
  and `tailClass` (`mainClassName`, `suffixClassName`, `tailClassName` in
  React); the unit picker's elements through `ItemUnitPicker`'s `rowClass`,
  `labelClass`, `actionsClass`, `secondaryClass`, `primaryClass` and
  `numberInputClass`; the grid through `Subscription.Grid`'s
  `class`/`className`.

  **Payment banners and the recovery button.** `PaymentRecoveryBanner`,
  `PaymentRecoveryButton` and `PaymentWarningBanner` put their defaults in the
  `creem-base:` layer like the cards, so a class you pass wins over them: an app
  can change the banner's padding with one class, where `p-0` used to lose to
  the default `px-4 py-3`. Each takes `unstyled`, which keeps only your classes,
  and `PaymentRecoveryButton` takes `errorClass` (React: `errorClassName`) for
  its error message. The recovery button is now the primary action
  (`button-filled`): it was a red, destructive-looking button, though it is the
  way out of a failed payment. The banners keep their warning colours, and
  `PaymentRecoveryBanner` its error colours once access is blocked.
  `PaymentWarningBanner` now uses the warning colour roles and the theme tokens
  instead of Tailwind's rose palette, and the shared banner shape (`radius-m`,
  `body-m` text).

- 655aada: Security: the server now decides how a customer's plan switch or unit
  change is charged. Before, a customer could send
  `updateBehavior: "proration-none"` themselves and upgrade without paying for
  the current period.

  **Action needed if your `<Subscription.Root>` uses
  `updateBehavior="proration-none"`,** also from a resolver: those changes are
  now rejected until you allow them on the server. Pass the same value or
  resolver to `new Creem(components.creem, { updateBehavior })`.
  - **New `updateBehavior` option on `new Creem(...)`.** It takes what the
    widget's prop takes. With it set, a request naming another behavior is
    rejected. Without it, the client's choice applies, except
    `"proration-none"`. Set it if your downgrades must wait for the period end.
  - **Plan switches follow the catalog.** With a `billingCatalog` on
    `new Creem(...)`, customers can only switch to its recurring plans. Add any
    plan you offer that is missing there.
  - **New `creem.subscriptions.updateFromClient(ctx, { entityId, ...args })`**
    for your own mutations. It replaces
    `creem.subscriptions.update(ctx, { entityId, ...parseSubscriptionUpdateArgs(args) })`,
    which keeps working but now rejects `"proration-none"`.
    `creem.subscriptions.update` applies no policy and is for changes your
    server decides.

### Patch Changes

- 2cdfdd6: A resent webhook whose expanded product predates `external_id` and
  `metadata` is mirrored again. creem 2.1's types require both keys, and Creem
  resends an event with the body it recorded, so such an event passed its
  signature check and was then refused with HTTP 400. After the signature check,
  the webhook route now gives the event's expanded products without those keys
  both as `null` (the event object's `product`, its `subscription.product`, its
  `checkout.product` and `checkout.subscription.product`), and so does
  `parseGeneratedWebhookEvent`. An event type this version doesn't know is
  parsed by the SDK as sent, with nothing filled, so its `raw` is the signed
  body. Metadata and other objects are left as sent, and the filled event is
  validated as parsed rather than written back to JSON, so every value (such as
  `-0`) stays as sent. The price label split behind the cards' split price is
  now a single linear scan, with the same results.
- Updated dependencies [ec334d9]
- Updated dependencies [e265df0]
- Updated dependencies [d7c8b33]
- Updated dependencies [ae02f52]
  - creem@2.4.0

## 0.7.0

### Minor Changes

- 91fb9a7: Safer descriptions, and no billing call the widget can't tie to what
  it shows.
  - **Behaviour change:** plan and product descriptions no longer pass raw HTML
    through. The shared Markdown renderer behind the pricing cards,
    `Product.Root` and `PlanChoice` (`renderMarkdown` and `renderMarkdownInline`
    from `@creem_io/convex/core`) escapes it, so `<b>Pro</b>` in a description
    now shows as that text instead of bold, and a description can't inject
    markup or script. Links and images keep working for http, https, mailto, tel
    and relative URLs; any other scheme (`javascript:`, `data:`, …), and a URL
    whose scheme part holds a character reference the filter can't decode,
    renders as the link's text or the image's alt text, shown as plain text.
    Markdown itself is unchanged: write `**Pro**` where a description used
    `<b>Pro</b>`.
  - A standalone Svelte `ScheduledChangeBanner` (outside any
    `Subscription.Root`) shown from explicit props without a `subscriptionId` no
    longer derives resume and undo. It didn't know which entity's billing it
    showed, so those calls went to whichever entity the resolver picked when
    they were sent. Pass `subscriptionId`, or your own `onResume` and
    `onUndoUpdate`, to offer them. A banner with `subscriptionId` behaves as
    before. Inside a `Subscription.Root` without `entityId`, a composed banner
    without `subscriptionId` offers its derived resume and undo only once the
    root shows its entity, that is once the root's billing model has loaded.
    App-supplied callbacks always work. React's banner never derived handlers.
  - `Product.Root` (React and Svelte) sends no checkout once it has unmounted,
    also outside a `Subscription.Root`: a checkout whose `onBeforeCheckout`
    resolves after that sends nothing. In React the billing gate of
    `Subscription.Root` and `Product.Root` now closes while React removes the
    widget, so a guard that resolves before the commit's passive cleanup is
    refused too. A saved checkout intent is still used up when a root starts
    resuming it, with the same timing as before: if that root is replaced or
    unmounts before its resumed checkout starts, or while its guard is pending,
    nothing is sent and the person starts the checkout again.
  - The resolver examples in the README, Quickstart, Integration guide and
    Concepts page read the caller through an internal query with `ctx.runQuery`,
    as `ApiResolver`'s context has only `runQuery`. The old examples called
    `ctx.auth.getUserIdentity()` and didn't type-check.

- 6b5a1ba: Bill a named entity, and choose a plan from a single choice.
  - `<Subscription.Root entityId>` bills that entity instead of the caller's
    default one, for example an organization the user administers without having
    switched to it. Only the generated `uiModel` and `checkouts.create` accept
    this optional `entityId` from the browser. They pass it to the resolver as
    its new second argument, `ApiResolveRequest`, and the resolver authorizes it
    like its default entity. A call that names an entity fails when the resolver
    returns another one, so a resolver written before this option never bills
    the wrong entity. With `entityId` set, the root offers only new checkouts:
    no plan switch, cancellation, resume or unit update, and a dialog open when
    `entityId` changes closes without acting. Such a root is purchase-only:
    billing widgets nested in it (`Product.Root`, `BillingEmail`,
    `Credits.Root`, `BillingPortal`, `BillingHistory`, `PaymentRecoveryButton`,
    `ScheduledChangeBanner`) render nothing and make no call, and log one
    console warning. Every billing call a root makes goes out only while it
    still bills the entity the action started for; a checkout or command refused
    this way shows "The billing entity changed, so nothing was sent". The
    checkout bills the entity named when the person chose, and `CheckoutIntent`
    carries it as `entityId`, so a saved intent resumes only in a
    `Subscription.Root` for the same entity, and `Product.Root` resumes only
    intents without one. A checkout guard that throws in `Product.Root` now
    shows its checkout error. `checkoutCreateArgs` still excludes the named
    `entityId` selector, so a custom wrapper declared with it alone rejects a
    call that names an entity (it now accepts `expectedEntityId`, below).
  - `<Subscription.Root layout="choice">` and the new `PlanChoice` primitive
    show the plans as one radio list with each plan's price and one "Continue to
    checkout" button, in React and Svelte, with `unstyled` and class props for
    styling. The choice offers only plans with a product for the selected cycle
    and opens on a cycle it can still sell (all mapped cycles when every plan is
    subscribed), never sells a plan of any active subscription again at another
    cycle, starts a new checkout for every purchase, and checks out a unit-based
    plan with the root's `units`. New optional labels, with English defaults:
    `subscription.continueToCheckout` and `subscription.choosePlan`.
  - `subscription.billingModelFailed` (optional): the Svelte `Subscription.Root`
    shows why the billing model failed to load instead of loading forever.
  - Inside a `Subscription.Root` without `entityId`, Svelte's
    `ScheduledChangeBanner`, its own or one composed as a child, no longer
    offers resume when `permissions.canResumeSubscription` switched it off, and
    sends resume and undo through the root. A standalone banner keeps deriving
    its handlers.
  - The server refuses a billing call for another entity than the one shown.
    `checkouts.create`, `subscriptions.update`, `.cancel`, `.resume`, `.pause`,
    `.cancelScheduledUpdate`, `plans.activate` and `credits.getBalance` take an
    optional `expectedEntityId`, which every connected widget sends from the
    model it displays, captured when the action starts. When the entity the call
    bills differs, it fails with a `ConvexError` with `code: "entity-changed"`
    and nothing is billed, changed or created, also when the resolver's default
    moved while a guard waited. The shared arg validators accept it (new
    `expectedEntityArgs` and `creditsGetBalanceArgs`), and the namespace methods
    check it, so custom wrappers that spread those args get the same check;
    **Upgrade your backend with this version** if it has a custom wrapper that
    declares its own args: it must accept `expectedEntityId` (spread
    `expectedEntityArgs`), or it rejects the widgets' calls.
    `credits.getBalance` also returns the balance's `entityId`, and a custom
    balance wrapper should return it too, or `Credits.Root`'s refreshes go
    unchecked. Widgets send `expectedEntityId` whenever they show an entity, not
    on `Credits.Root`'s first load or a checkout before the billing model
    loaded. A saved checkout intent carries it, and a choice checkout resumes
    only while the choice would sell that tier.
  - A `Subscription.Root` without `entityId` renders nothing inside one with an
    `entityId`, a root's checkout still awaiting its guard sends nothing once
    the root unmounts, a choice checkout saved before sign-in resumes next to an
    active subscription, and a group change in the choice layout moves to a
    cycle it can sell.

### Patch Changes

- e604774: Send period-end plan and unit changes to Creem before the renewal.
  The scheduled job used to run exactly at `currentPeriodEnd`, the moment Creem
  charges the renewal, so a downgrade could miss its own renewal and bill the
  old product or unit count for one more period. It now runs one hour earlier
  (or immediately when less than an hour remains), still with `proration-none`,
  so the change charges and refunds nothing and the renewal bills the new
  product or count. The scheduled update's `effectiveAt` stays the period end,
  and changes to an app-owned plan still apply at the period end. The lead time
  is exported as `DEFAULT_PERIOD_END_UPDATE_LEAD_MS` and can be set with the new
  `periodEndUpdateLeadMs` option of `new Creem(...)`, which rejects negative
  values.

## 0.6.0

### Minor Changes

- 2020a54: Every SDK method now takes one request object, then the optional
  `RequestOptions`:
  `creem.products.update({ id, updateProductRequestEntity }, options)` instead
  of `creem.products.update(id, body, options)`. The HTTP API doesn't change.
  Why: with positional arguments, a new optional API parameter was inserted
  before `options`, so existing calls stopped compiling (and in JavaScript sent
  the options object as that parameter). With a request object, a new parameter
  of an operation that already has one is a new optional property and no call
  changes, so upcoming parameters such as `dry_run`, `If-None-Match` and
  `If-Match` on those operations arrive in minor releases. The 17 methods that
  take only a body keep taking it; the migration guide says what changes if one
  of them gains a parameter.
  - A method whose parameters are all optional still takes the object:
    `creem.products.search()` becomes `creem.products.search({})`.
  - The bundled MCP server's tools take the same request object
    (`{ "request": { … } }`).
  - The CLI moves to the new signatures; its existing commands and flags don't
    change. `subscriptions list --status` accepts any status, and a billing type
    the CLI doesn't know is shown as it is instead of as recurring.
  - Response enums are open: a value the API adds later comes through as a
    string instead of failing the response. The same holds for webhook payloads
    parsed with `parseWebhookEventEntity` / `constructWebhookEventEntity`, and
    an unknown event type comes back as the unknown variant
    (`eventType: "UNKNOWN"`, the payload in `raw`) instead of throwing. A known
    event type whose payload doesn't match its schema, or a payload without an
    `eventType`, still throws. So new values and new webhook event types are
    minor releases from now on. A `switch` over the known values is no longer
    exhaustive: a `never` exhaustiveness check no longer compiles, and neither
    does a function that returns from every case when its return type is
    declared or `noImplicitReturns` is on (with an inferred return type it
    compiles and its return type gains `undefined`). Add a `default` branch.
  - `@creem_io/convex` calls the new signatures and now needs `creem` 2 as its
    peer dependency (`^2.0.0`); its component API doesn't change, except that a
    credit entry's `side` is typed as a string, because the SDK now passes a
    side the API adds later through. The webhook route acknowledges an event
    type it doesn't know with `202` instead of answering `400`, so Creem stops
    retrying it. A malformed payload of a known event type, or one without an
    `eventType`, still gets `400`, and the route and the `parseSubscription` /
    `parseCheckout` / `parseProduct` / `parseRefund` helpers log only what
    failed, not the payload. `parseGeneratedWebhookEvent` now parses with the
    SDK's `parseWebhookEventEntity`, so it follows the same rules.

  `packages/sdk/MIGRATION.md` lists every changed method next to its new form.

### Patch Changes

- Updated dependencies [2020a54]
- Updated dependencies [2020a54]
  - creem@2.0.0

## 0.5.0

### Minor Changes

- 3d8809c: Add billing email management. The Creem customer portal cannot change
  the email address invoices and receipts go to, so apps can now offer it
  themselves:
  - `creem.customers.billingEmail(ctx, { entityId })` reads the address from
    Creem and `creem.customers.updateBillingEmail(ctx, { entityId, email })`
    changes it. Both return `{ status: "ok", email }`, or
    `{ status: "no-customer" }` before the entity's first checkout. An update
    reads the customer back from Creem and stores that address on the Convex
    customer record, together with Creem's `updated_at`; a readback that is not
    newer than the stored one is ignored, so overlapping saves that finish out
    of order keep the newest address. The customer record gains an optional
    `emailUpdatedAt` field for this.
  - `creem.api({ resolve })` generates `customers.billingEmail` and
    `customers.updateBillingEmail` actions; export them as
    `customersBillingEmail` and `customersUpdateBillingEmail` and
    `connectCreemApi` wires them. Both take the `expectedEntityId` the caller
    displays and return `{ status: "entity-changed" }` without touching Creem
    when the resolver now picks another entity. `customersBillingEmailArgs` and
    `customersUpdateBillingEmailArgs` are exported for custom RBAC wrappers.
  - New `<BillingEmail>` widget for React and Svelte. `<BillingEmail />` renders
    a ready-made layout; for custom markup, compose `BillingEmail.Root` with
    `Title`, `Description`, `Label`, `Input`, `Save`, `Status`, `Error`, and
    `Retry`, which wire labels, descriptions, and errors to the input and
    support `unstyled`. It is hidden until the entity has a Creem customer and
    when the new `canManageBillingEmail` permission is `false`. It reloads
    instead of saving when the entity changed underneath it, offers a retry
    after a failed load, and its labels live under `billingEmail` in the i18n
    labels.

  The `creem` peer dependency now requires `^1.12.0`, the first SDK release
  whose customer update sends `email`.

- a3cc645: Scope subscriptions and orders to the billing entity, not just the
  Creem customer. Creem keeps one customer per store and email address, so a
  person who checks out for two billing entities (a personal account and an
  organization, say) maps both to the same customer, and each entity used to
  see, and could act on, the other's subscriptions and orders.
  - Subscriptions and orders get an indexed, write-once `entityId` owner, taken
    from the checkout's `convexBillingEntityId`. Verified webhooks can fill a
    missing owner even when they arrive out of order, but never change an
    existing one. Webhook side effects follow the stored row after the guarded
    write: its owner and customer decide the customer mapping, and its status
    decides whether app-owned plans end.
  - `listAllUserSubscriptions`, `listUserSubscriptions`,
    `getCurrentSubscription`, `listUserOrders`, the billing snapshot,
    `getBillingModel` and `uiModel` read the entity's rows through the new
    index. Subscription commands (`update`, `cancel`, `resume`, `pause`,
    `cancelScheduledUpdate`) reject a subscription ID that belongs to another
    entity, like an unknown ID, and period-end updates are checked again when
    they apply.
  - A new `customerEntityHistory` table keeps every entity ever mapped to a
    Creem customer. New component queries `listCustomerEntities` (at most 100
    entities, with a `truncated` flag) and `isCustomerShared`, and client method
    `creem.customers.isShared(ctx, { entityId })`; a customer counts as shared
    when another entity is or was mapped to it or owns one of its rows.
  - While the customer is shared, `customers.portalUrl` throws a `ConvexError`
    with `code: "shared-customer"` (`<BillingPortal>` and
    `<PaymentRecoveryButton>` show the new `portal.sharedCustomer` label), and
    `customers.updateBillingEmail` returns `{ status: "shared-customer" }`
    without changing anything (`<BillingEmail>` shows
    `billingEmail.sharedCustomer`).
  - Existing deployments: run the new `backfillBillingEntityTags` component
    mutation once after deploying, passing back its `cursor` until `isDone` (at
    most 25 rows per call; if a call fails on Convex's read limit because rows
    carry very large metadata, retry the same `cursor` with a smaller
    `batchSize`). It establishes recorded `convexBillingEntityId` claims before
    inferring owners of rows that record none. Until it has run, recorded claims
    still count, a claim naming another entity counts as sharing, untagged rows
    count only for a customer no other entity has touched, and only the first 50
    rows without an owner per table and customer are read (a customer with more
    counts as shared), so billing visibility and access can be incomplete until
    the backfill completes.
  - A checkout that references its subscription by ID gives a stored
    subscription without an owner the checkout's claim (new component mutation
    `claimSubscriptionOwner`). If that checkout arrives before any subscription
    webhook and the later subscription webhook records no
    `convexBillingEntityId`, the subscription keeps no owner.
  - `activateScheduledAppPlanAssignment` and `cancelScheduledAppPlanAssignment`
    now require `entityId` and change only that entity's assignment, and a
    queued cancellation for another entity's subscription is dropped like a
    foreign period-end update; lifecycle compensation restores only assignments
    and scheduled updates of the subscription's owner.
  - Transactions (`transactions.search`, `<BillingHistory>`) and Customer
    Credits stay scoped to the Creem customer.

## 0.4.1

### Patch Changes

- 3cf0b89: Include consistent MIT licensing, repository metadata, release
  documentation, and explicit workspace dependency references in published
  package artifacts, and make dual CommonJS/ESM type entrypoints resolve to
  their matching declaration format.
- Updated dependencies [3cf0b89]
  - creem@1.6.2

## 0.4.0

### Minor Changes

- 9bf9f20: This is a big feature release with breaking changes.

  Features:
  - i18n support for all billing UI text
  - Usage limits / feature gates (`usageLimits`) with scoped trial expiry and
    `eligibilityScopeId` in the catalog
  - Credits widgets for React and Svelte (`Credits*` components)
  - Billing history widget (`BillingHistory`)
  - Payment recovery primitives (`PaymentRecoveryBanner`,
    `PaymentRecoveryButton`)
  - Provider factories: `createCreemReact` / `createCreemSvelte` with
    `CreemConvexProvider`
  - Subscription widget slots (`SubscriptionGrid`, `SubscriptionGroup`,
    `SubscriptionGroupSelector`, `SubscriptionIntervalSelector`,
    `SubscriptionItem*` slot components, `SubscriptionUnitPicker`)
  - `cancelPendingScheduledSubscriptionUpdates` mutation; scheduled-update
    cancellation integrated into the subscription update flow
  - Product descriptions render markdown tables
  - Hosted docs at docs.creem.io/code/sdks/convex, including an agent-oriented
    Integration Guide with a brownfield migration checklist
  - Entity-scoped Customer Credits helpers for trusted app-owned grants and
    spending
  - Packed-package compatibility audit for the intentional ESM/bundler support
    contract
  - `PlanCatalogEntry.trialDays` declares the length of a Creem-managed trial,
    so the pricing card can offer it before checkout instead of a plain
    "Subscribe". Creem's product API does not expose trial configuration, so
    this mirrors the dashboard until config-as-code can drive both. New
    `BillingLabels.subscription` keys: `startFreeTrial` and `trialDaysFree`.
  - `connectCreemApi(api.billing)` builds the connected widget API from the
    generated exports
  - `@creem_io/convex/core` — a browser-safe, framework-neutral entry for
    catalog and snapshot helpers, so sharing a catalog between server and
    browser code no longer pulls the Creem Node SDK into your bundle
  - Every generated function declares a real Convex `returns` validator, so
    clients infer concrete result types instead of `any`
  - Shared `BillingContextValue` contract in `core/` — the integration-agnostic
    seam the widgets will consume
  - Subscription plan/group/cycle derivation extracted to
    `core/subscriptionModel.ts` and shared by the React and Svelte roots
  - `Subscription.Grid` honours the root's `columns` prop, so composed and
    default layouts agree
  - React and Svelte subscription widgets now share one plan-target resolver,
    update-command builder, and optimistic state projector, with lifecycle
    compensation that restores subscription, scheduled-update, and app-plan
    state together after failed Creem calls

  Fixes:
  - Expired subscriptions kept granting access indefinitely. Terminal statuses
    are now closed out, so access ends when the subscription does. `unpaid` and
    `paused` stay open so payment-recovery UI can still act on them
  - A lapsed trial stayed "active" until some unrelated write happened to re-run
    the query. Trial expiry is now driven by a scheduled mutation, so it reaches
    subscribed clients on time
  - A signed-in customer on the free tier was shown no current plan, and the
    free card offered "Get started" to someone already on it
  - When Creem issued a new customer ID for an entity (test/live switch,
    customer re-created), the stale mapping made every subscription and order
    lookup miss — a paying user saw nothing
  - `subscriptions.getCurrent` threw when a subscription referenced a product
    that had not been synced yet, taking down every query composed on top of it
  - Timestamps from Creem are normalized to UTC on write. Offset-form timestamps
    sorted incorrectly against UTC values, which could misclassify trial expiry
    and webhook staleness
  - Orders arriving without a customer ID were stored where no query could reach
    them; the webhook now fails loudly and Creem retries
  - Resuming a subscription Creem had already ended silently left the UI showing
    an active subscription that did not exist
  - A credit grant with a non-integer amount crashed the refund webhook,
    returning 5xx and putting Creem into a retry loop
  - Checkout buttons stayed enabled while a checkout was in flight, so a second
    click could open a second checkout session

  Upgrading from 0.3.x? Read the
  [migration guide](http://docs.creem.io/code/sdks/convex/migration#upgrading-from-0-3-x)
  — it covers every breaking change, including new required peer dependencies,
  removed primitives, and changed return shapes.

### Patch Changes

- c3be179: Bump creem SDK dependency to 1.6.0

## 0.3.2

### Patch Changes

- bb581ac: Bump creem SDK dependency to 1.5.3

## 0.3.1

### Patch Changes

- a979bc4: Bump creem SDK dependency to 1.5.1

## 0.3.0

Breaking changes

- Update convex-svelte package references to @mmailaender/convex-svelte

## 0.2.0

Features

- Tables in product descriptions

Fix

- Markdown rendering in product descriptions

## 0.1.0

- Initial npm release of this package.
- Convex component for Creem billing:
  - Webhook sync engine (customers, subscriptions, orders, products).
  - `creem.api({ resolve })` convenience exports for common billing flows.
  - Resource namespaces for direct API access (`creem.subscriptions.*`,
    `creem.checkouts.*`, `creem.products.*`, `creem.customers.*`,
    `creem.orders.*`).
- Billing UI helpers:
  - React widgets/primitives (`./react` export).
  - Svelte 5 widgets/primitives (`./svelte` export).
  - Shared styles export (`./styles`).
