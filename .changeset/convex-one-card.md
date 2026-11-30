---
"@creem_io/convex": minor
---

One pricing card, built from its parts. The single-choice layout from 0.7.0 is removed.

**Removed:** `<Subscription.Root layout="choice">`, the `PlanChoice` primitive (React and Svelte) with React's `PlanChoiceProps`, and the optional labels `subscription.continueToCheckout` and `subscription.choosePlan`. A label object that still sets those two no longer type-checks; delete them. To offer a purchase-only choice, keep `<Subscription.Root entityId>`, which renders the cards and starts only new checkouts, and compose the cards as below.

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

Reorder the parts, leave some out, or put your own markup between them. Every built-in class of the card, its parts, the grid and the selectors sits in the `creem-base:` variant, so your `class`/`className` always wins, and `<Subscription.Root unstyled>` leaves only your classes on all of them.

- New parts: `ItemHeader` (title and badge row), `ItemActions` (the column under the price, which keeps the action and trial rows as tall on every card of a grid) and `ItemTrialCaption` ("14 days free", or an empty row while a sibling card offers a trial).
- Renamed: `Subscription.UnitPicker` is `Subscription.ItemUnitPicker` and `Subscription.Cancel` is `Subscription.ItemCancel`. The old names still work and are deprecated.
- New types: `SubscriptionItemContextValue` and `PlanCardState`, `PlanCardBadge`, `PlanCardPrice` and `PlanCardAction` from the React and Svelte entry points, and React's `PricingCardProps`. The item context's new `card` field holds the resolved state the parts render, and `runAction` runs the card's call to action, for a part of your own.
- `PricingCard` takes `children` (its parts) and `unstyled`; `PricingSection` and `NumberInput` take `unstyled`.

**Behaviour changes for composed cards.** The parts now show exactly what the default card shows:

- A composed `Subscription.Item` renders inside the card frame (rounded surface, padding, a border on a recommended plan). Its `class` styles the frame and wins over those defaults; under `unstyled` the frame keeps only your class, as before.
- `ItemPrice` renders the amount, interval and trailing text as three spans. Its `class` styles the row; style the amount with `mainClass` (React: `mainClassName`), the interval with `suffixClass` and the rest with `tailClass`. A `class` that set the amount's font, such as `display-s`, moves to `mainClass` in a styled root.
- `ItemCTA` uses the card's labels ("Subscribe", "Start free trial", "Buy now", "Switch interval", "Get started"), offers contact sales and the scheduled plan's disabled button, and renders nothing on the subscribed card, where it used to render a disabled "Current plan" button; `activeLabel` is removed. `checkoutLabel` now also names an app-owned plan's activation.
- `ItemBadge` shows "Current plan" (it showed "Current"), a trial's days left, and "Scheduled" on a pending switch's target.
- `ItemDescription` renders Markdown, as the default card does.
- `ItemCancel` renders only on the card of the subscribed product, and steps aside while the change-units flow is open.
- `ItemUnitPicker` renders where the default card shows unit controls. On the subscribed card without unit updates it shows the quantity only with `detailed`.
- The parts' default look is the card's, instead of the earlier zinc and blue utilities.
