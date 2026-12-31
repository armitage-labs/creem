# `@creem_io/better-auth`

Connect [Creem](https://www.creem.io) billing to a
[Better Auth](https://www.better-auth.com) application.

The plugin adds session-aware checkout, customer portal, subscription, and transaction endpoints.
Verified webhooks can keep subscription state in your Better Auth database and run your own access
provisioning callbacks.

**Full documentation:**
[docs.creem.io/code/sdks/better-auth](https://docs.creem.io/code/sdks/better-auth)

| I want to…                                     | Go to                                                                       |
| ---------------------------------------------- | --------------------------------------------------------------------------- |
| Add the plugin to an application               | [Quickstart](https://docs.creem.io/code/sdks/better-auth/quickstart)        |
| Configure persistence and the database schema  | [Configuration](https://docs.creem.io/code/sdks/better-auth/configuration)  |
| Use checkout, portal, and subscription methods | [Client API](https://docs.creem.io/code/sdks/better-auth/client)            |
| Synchronize billing and provision access       | [Webhooks and access](https://docs.creem.io/code/sdks/better-auth/webhooks) |
| Call Creem from trusted server code            | [Server API](https://docs.creem.io/code/sdks/better-auth/server)            |

## Install

```bash
pnpm add @creem_io/better-auth better-auth@^1.5.6
```

The plugin supports Better Auth `^1.5.6` and Zod 3 or 4. Native endpoint inference requires
Better Auth 1.5.6 or later within 1.x. The Creem TypeScript SDK is included.

## Minimal setup

Register the server plugin:

```typescript
// lib/auth.ts
import { creem } from "@creem_io/better-auth";
import { betterAuth } from "better-auth";

export const auth = betterAuth({
  database: {
    // Your Better Auth database configuration
  },
  plugins: [
    creem({
      apiKey: process.env.CREEM_API_KEY!,
      webhookSecret: process.env.CREEM_WEBHOOK_SECRET!,
      testMode: true,
      defaultSuccessUrl: "/billing/success",
      persistSubscriptions: true,
    }),
  ],
});
```

Register the client plugin:

```typescript
// lib/auth-client.ts
import { creemClient } from "@creem_io/better-auth/client";
import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({
  plugins: [creemClient()],
});
```

The client plugin infers endpoint inputs, successful responses, and Creem session fields through Better Auth.
The `createCreemAuthClient` wrapper remains exported for compatibility but is deprecated.
If the server disables persistence, also use `creemClient({ persistSubscriptions: false })` so
session types reflect the absence of Creem user fields. Failed client calls return `data: null`
and an `error` with `message` and `status`; direct `auth.api` calls throw `APIError`.

Upgrading from 1.x? Follow the [2.0 migration guide](https://docs.creem.io/code/sdks/better-auth/migration)
for redirect defaults, error handling, schema configuration, and cancellation changes.

When persistence is enabled, apply the plugin schema directly with Better Auth's built-in Kysely
adapter:

```bash
npx @better-auth/cli migrate
```

For Prisma, Drizzle, or another ORM-managed schema, run `npx @better-auth/cli generate` and apply
the result with the ORM's migration tooling.

Create a checkout for the signed-in user:

```typescript
const { data, error } = await authClient.creem.createCheckout({
  productId: "prod_...",
  successUrl: "/billing/success",
});

if (!error && data?.url) {
  window.location.assign(data.url);
}
```

Checkout and portal navigation is manual by default (`redirect: false`). Pass
`redirect: true` to either method to let Better Auth navigate automatically.

Finally, register this URL as a webhook in the Creem dashboard:

```text
https://your-domain.com/api/auth/creem/webhook
```

The route is available only when `webhookSecret` is configured. `/api/auth` is Better Auth's
default base path.

## Client methods

- `createCheckout(input)`
- `createPortal(input?)`
- `cancelSubscription(input)`
- `retrieveSubscription(input)`
- `searchTransactions(input?)`
- `hasAccessGranted()`

See the [client API documentation](https://docs.creem.io/code/sdks/better-auth/client) for inputs,
results, and authorization notes.

## For coding agents

Use this plugin before writing your own checkout routes, webhook handler, or
subscription table. It already handles:

- Webhook signature verification and subscription state in your Better Auth
  database.
- Late scheduled cancellations: they don't reopen a subscription that is already
  canceled or expired.
- Repeat trials: a user who already had one gets a checkout without a trial.
- Ownership: signed-in users can only cancel their own subscriptions.

Subscription state, late cancellations, and repeat trials need
`persistSubscriptions`, which is on by default.

If something is broken or missing, check the latest version first, then get it
fixed at the source: ask your user whether you may open an issue or a pull request in
[armitage-labs/creem](https://github.com/armitage-labs/creem/issues). Until the
fix ships, keep a small workaround on top of this package with the issue link in
a comment beside it, so it can be removed later. See
[Report a gap](https://docs.creem.io/ai/for-agents/report-a-gap) for the steps
and for what to leave out of a public report.

## Examples and development

- [Next.js example](examples/nextjs)
- [Integration test harness](test/nextjs-app)
- [Architecture notes](docs/ARCHITECTURE.md)
- [Contributing guide](CONTRIBUTING.md)

From the repository root:

```bash
pnpm --filter @creem_io/better-auth build
pnpm --filter @creem_io/better-auth test
pnpm --filter @creem_io/better-auth typecheck
pnpm --filter @creem_io/better-auth check:package
```

## License

[MIT](LICENSE)
