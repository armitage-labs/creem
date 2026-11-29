---
"@creem_io/convex": minor
---

Safer descriptions, and no billing call the widget can't tie to what it shows.

- **Behaviour change:** plan and product descriptions no longer pass raw HTML through. The shared Markdown renderer behind the pricing cards, `Product.Root` and `PlanChoice` (`renderMarkdown` and `renderMarkdownInline` from `@creem_io/convex/core`) escapes it, so `<b>Pro</b>` in a description now shows as that text instead of bold, and a description can't inject markup or script. Links and images keep working for http, https, mailto, tel and relative URLs; any other scheme (`javascript:`, `data:`, …) renders as the link's text or the image's alt text. Markdown itself is unchanged: write `**Pro**` where a description used `<b>Pro</b>`.
- A standalone Svelte `ScheduledChangeBanner` (outside any `Subscription.Root`) shown from explicit props without a `subscriptionId` no longer derives resume and undo. It didn't know which entity's billing it showed, so those calls went to whichever entity the resolver picked when they were sent. Pass `subscriptionId`, or your own `onResume` and `onUndoUpdate`, to offer them. A banner with `subscriptionId`, or inside a root, behaves as before. React's banner never derived handlers.
- `Product.Root` (React and Svelte) sends no checkout once it has unmounted, also outside a `Subscription.Root`: a checkout whose `onBeforeCheckout` resolves after that sends nothing.
- The resolver examples in the README, Quickstart, Integration guide and Concepts page read the caller through an internal query with `ctx.runQuery`, as `ApiResolver`'s context has only `runQuery`. The old examples called `ctx.auth.getUserIdentity()` and didn't type-check.
