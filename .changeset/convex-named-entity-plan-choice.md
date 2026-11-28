---
"@creem_io/convex": minor
---

Bill a named entity, and choose a plan from a single choice.

- `<Subscription.Root entityId>` bills that entity instead of the caller's
  default one, for example an organization the user administers without having
  switched to it. Only the generated `uiModel` and `checkouts.create` accept
  this optional `entityId` from the browser. They pass it to the resolver as its
  new second argument, `ApiResolveRequest`, and the resolver authorizes it like
  its default entity. A call that names an entity fails when the resolver
  returns another one, so a resolver written before this option never bills the
  wrong entity. With `entityId` set, the root offers only new checkouts: no plan
  switch, cancellation, resume or unit update, and a dialog open when `entityId`
  changes closes without acting. The checkout bills the entity named when the
  person chose, and `CheckoutIntent` carries it as `entityId`, so a saved intent
  resumes only in a root for the same entity. `checkoutCreateArgs` is unchanged:
  a custom wrapper declared with it alone rejects a call that names an entity.
- `<Subscription.Root layout="choice">` and the new `PlanChoice` primitive show
  the plans as one radio list with each plan's price and one "Continue to
  checkout" button, in React and Svelte, with `unstyled` and class props for
  styling. The choice offers only plans with a product for the selected cycle,
  never sells the subscribed plan again at another cycle, starts a new checkout
  for every purchase, and checks out a unit-based plan with the root's `units`.
  New optional labels, with English defaults: `subscription.continueToCheckout`
  and `subscription.choosePlan`.
- `subscription.billingModelFailed` (optional): the Svelte `Subscription.Root`
  shows why the billing model failed to load instead of loading forever.
- Inside `Subscription.Root`, Svelte's `ScheduledChangeBanner` no longer offers
  resume when the root switched it off, through
  `permissions.canResumeSubscription` or `entityId`. A standalone banner keeps
  deriving its handlers.
