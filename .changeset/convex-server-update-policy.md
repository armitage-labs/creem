---
"@creem_io/convex": minor
---

Security: the server now decides how a customer's plan switch or unit change is charged. Before, a customer could send `updateBehavior: "proration-none"` themselves and upgrade without paying for the current period.

**Action needed if your `<Subscription.Root>` uses `updateBehavior="proration-none"`,** also from a resolver: those changes are now rejected until you allow them on the server. Pass the same value or resolver to `new Creem(components.creem, { updateBehavior })`.

- **New `updateBehavior` option on `new Creem(...)`.** It takes what the widget's prop takes. With it set, a request naming another behavior is rejected. Without it, the client's choice applies, except `"proration-none"`. Set it if your downgrades must wait for the period end.
- **Plan switches follow the catalog.** With a `billingCatalog` on `new Creem(...)`, customers can only switch to its recurring plans. Add any plan you offer that is missing there.
- **New `creem.subscriptions.updateFromClient(ctx, { entityId, ...args })`** for your own mutations. It replaces `creem.subscriptions.update(ctx, { entityId, ...parseSubscriptionUpdateArgs(args) })`, which keeps working but now rejects `"proration-none"`. `creem.subscriptions.update` applies no policy and is for changes your server decides.
