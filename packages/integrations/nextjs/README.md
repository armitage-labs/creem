# `@creem_io/nextjs`

Checkout, customer portal, and verified webhook helpers for the Next.js App Router.

**Full documentation:**
[docs.creem.io/code/sdks/nextjs](https://docs.creem.io/code/sdks/nextjs)

## Install

```bash
pnpm add @creem_io/nextjs
```

Requires Next.js 13 or newer and React 18 or newer.

## Minimal setup

Create a checkout route:

```typescript
// app/checkout/route.ts
import { Checkout } from "@creem_io/nextjs";

export const GET = Checkout({
  apiKey: process.env.CREEM_API_KEY!,
  testMode: true,
  defaultSuccessUrl: "/billing/success",
});
```

Render a checkout link:

```tsx
import { CreemCheckout } from "@creem_io/nextjs";

export default function PricingPage() {
  return <CreemCheckout productId="prod_...">Subscribe</CreemCheckout>;
}
```

Handle webhooks:

```typescript
// app/api/webhook/creem/route.ts
import { Webhook } from "@creem_io/nextjs";

export const POST = Webhook({
  webhookSecret: process.env.CREEM_WEBHOOK_SECRET!,
  onCheckoutCompleted: async ({ customer, product }) => {
    console.log(`${customer.email} purchased ${product.name}`);
  },
});
```

Callbacks must be idempotent because webhook deliveries can be retried.
Granting or revoking application access requires a trusted user ID; follow the authenticated
checkout pattern in the full guide before using the access callbacks.

## Exports

| Export          | Purpose                                                     |
| --------------- | ----------------------------------------------------------- |
| `CreemCheckout` | Builds a link to your checkout route.                       |
| `CreemPortal`   | Builds a link to your customer portal route.                |
| `Checkout`      | Creates checkout sessions and redirects to Creem.           |
| `Portal`        | Creates customer billing links and redirects to the portal. |
| `Webhook`       | Verifies and dispatches Creem webhook events.               |

See the [Next.js adapter guide](https://docs.creem.io/code/sdks/nextjs) for all props, route setup,
access callbacks, and security guidance.
See [Common gotchas](https://docs.creem.io/code/sdks/nextjs#common-gotchas) for webhook field names,
timestamps, checkout amounts, and metadata.

## For coding agents

Use these helpers before writing your own checkout, portal, or webhook routes. They
already handle:

- Webhook signature verification against the raw request body.
- A typed callback for each supported event.
- The mapping from subscription events to access: `onGrantAccess` and
  `onRevokeAccess` run for the events that should change it.

If something is broken or missing, check the latest version first, then get it
fixed at the source: ask your user whether you may open an issue or a pull request in
[armitage-labs/creem](https://github.com/armitage-labs/creem/issues). Until the
fix ships, keep a small workaround on top of this package with the issue link in
a comment beside it, so it can be removed later. See
[Report a gap](https://docs.creem.io/ai/for-agents/report-a-gap) for the steps
and for what to leave out of a public report.

## Example and development

- [Runnable example](example)
- [Contributing guide](../../../CONTRIBUTING.md)

From the repository root:

```bash
pnpm --filter @creem_io/nextjs build
pnpm --filter @creem_io/nextjs typecheck
pnpm --filter @creem_io/nextjs check:package
```

## License

[MIT](LICENSE)
