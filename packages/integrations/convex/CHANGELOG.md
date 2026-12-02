# Changelog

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
