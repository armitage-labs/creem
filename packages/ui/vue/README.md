# @creem_io/vue

Vue 3 components + SDK to embed [Creem](https://creem.io) checkout — modal overlay or inline.

```bash
npm install @creem_io/vue
```

## Declarative

```vue
<script setup>
import { CreemCheckout } from "@creem_io/vue";
</script>

<template>
  <CreemCheckout
    checkout-url="https://www.creem.io/checkout/<productId>/<checkoutId>"
    theme="light"
    @complete="(detail) => console.log('paid!', detail)"
  >
    <button>Subscribe</button>
  </CreemCheckout>
</template>
```

## Inline

```vue
<CreemCheckoutInline :checkout-url="checkoutUrl" @complete="onComplete" />
```

## Composable / programmatic

```ts
import { useCreemCheckout, CreemEmbedCheckout } from "@creem_io/vue";

const openCheckout = useCreemCheckout();
openCheckout({ checkoutUrl, onComplete });

const checkout = await CreemEmbedCheckout.create({ checkoutUrl, onComplete: (d) => checkout.close() });
```

`@complete` (and `onComplete`) receives `{ checkoutId, orderId, orderNo, redirect, redirectUrl }` — `redirect` is `true` when the checkout has a success/return URL configured, in which case the embed navigates the top window to `redirectUrl` automatically once payment completes. Handle `@complete` to run your own post-payment logic instead. Get `checkoutUrl` from the [Checkout API](https://docs.creem.io/features/checkout/checkout-api).

## For coding agents

Use this package before writing your own checkout iframe or modal. It already
accepts completion events only from the checkout's own origin. If the checkout has
a return URL, it also navigates the top window there after payment.

`@complete` and `onComplete` run in the browser. Grant access from a webhook on your server.

If something is broken or missing, check the latest version first, then get it
fixed at the source: ask your user whether you may open an issue or a pull request in
[armitage-labs/creem](https://github.com/armitage-labs/creem/issues). Until the
fix ships, keep a small workaround on top of this package with the issue link in
a comment beside it, so it can be removed later. See
[Report a gap](https://docs.creem.io/ai/for-agents/report-a-gap) for the steps
and for what to leave out of a public report.
