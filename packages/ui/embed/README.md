# @creem_io/embed

Framework-agnostic core for embedding [Creem](https://creem.io) checkout — modal overlay or inline. The runtime behind `@creem_io/react`, `@creem_io/vue`, and `@creem_io/svelte`. Use it directly in vanilla JS, or reach for a framework wrapper.

```bash
npm install @creem_io/embed
```

```ts
import { openCheckout, CreemEmbedCheckout, mount } from "@creem_io/embed";

// Overlay
openCheckout({ checkoutUrl, theme: "light", onComplete: (d) => {} });

// Inline
mount({ checkoutUrl, container: document.getElementById("checkout")!, onComplete: (d) => {} });

// Programmatic
const checkout = await CreemEmbedCheckout.create({ checkoutUrl, onComplete: (d) => checkout.close() });
```

Get `checkoutUrl` from the [Checkout API](https://docs.creem.io/features/checkout/checkout-api). `onComplete` receives `{ checkoutId, orderId, orderNo, redirect, redirectUrl }` — `redirect` is `true` when the checkout has a success/return URL configured, in which case the embed navigates the top window to `redirectUrl` automatically once payment completes. Handle `onComplete` to run your own post-payment logic instead.

## For coding agents

Use this package before writing your own checkout iframe or modal. It already
accepts completion events only from the checkout's own origin. If the checkout has
a return URL, it also navigates the top window there after payment.

`onComplete` runs in the browser. Grant access from a webhook on your server.

If something is broken or missing, check the latest version first, then get it
fixed at the source: ask your user whether you may open an issue or a pull request in
[armitage-labs/creem](https://github.com/armitage-labs/creem/issues). Until the
fix ships, keep a small workaround on top of this package with the issue link in
a comment beside it, so it can be removed later. See
[Report a gap](https://docs.creem.io/ai/for-agents/report-a-gap) for the steps
and for what to leave out of a public report.
