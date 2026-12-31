# [1.1.0](https://github.com/armitage-labs/creem-betterauth/compare/v1.0.2...v1.1.0) (2026-03-10)

## 3.0.5

### Patch Changes

- 027b916: Store the new product when a subscription changes plan. Subscription webhooks now update `productId` on the `creem_subscription` record, so `hasAccessGranted` and `getActiveSubscriptions` no longer return the previous plan's product.
- Updated dependencies [4a58a8c]
- Updated dependencies [0d9c0aa]
  - creem@2.8.0

## 3.0.4

### Patch Changes

- 37aad0f: Bump creem SDK dependency to 2.7.0

## 3.0.3

### Patch Changes

- 5f70256: Bump creem SDK dependency to 2.6.0

## 3.0.2

### Patch Changes

- 9c4e2f0: Bump creem SDK dependency to 2.5.0

## 3.0.1

### Patch Changes

- 7f6bcc9: Security: the plugin's endpoints now act only on the signed-in user's own customer and subscriptions.
  - Users can no longer set `creemCustomerId` and `hadTrial` through sign-up or `updateUser`. Only the webhook handler writes them.
  - `createPortal` and `searchTransactions` return `403` for a `customerId` other than the user's stored one, and `400` when the user has none. `searchTransactions` therefore no longer works with `persistSubscriptions: false`; use the helper from `@creem_io/better-auth/server`.
  - `cancelSubscription` and `retrieveSubscription` return `404` for a subscription that is neither stored for the user nor has their user ID as `referenceId` metadata. They now also act on the subscription you name; before, a stored one took precedence over the `id`.

  After upgrading, check the `creemCustomerId` values already stored: compare them with the user's `creem_subscription` records, or with the customer's email in Creem.

- Updated dependencies [ec334d9]
- Updated dependencies [e265df0]
- Updated dependencies [d7c8b33]
- Updated dependencies [ae02f52]
  - creem@2.4.0

## 3.0.0

### Major Changes

- 2020a54: The plugin now uses `creem` 2. Its options, endpoints and hooks don't change, but `createCreemClient()` returns a `creem` 2 client, whose methods take one request object: `createCreemClient(config).subscriptions.get({ subscriptionId: "sub_123" })` instead of `.subscriptions.get("sub_123")`. If you call the SDK through `createCreemClient()`, update those calls as listed in `creem`'s [migration guide](https://github.com/armitage-labs/creem/blob/main/packages/sdk/MIGRATION.md).

  `retrieveSubscription` and `searchTransactions` pass through values the API adds later, as `creem` 2 does: a subscription's `status`, `mode` and `collectionMethod`, and a transaction's `type`, `status` and `mode` are typed as their known values or any other string. A `switch` over the known values is no longer exhaustive: a `never` exhaustiveness check no longer compiles, and neither does a function that returns from every case when its return type is declared or `noImplicitReturns` is on (with an inferred return type it compiles and its return type gains `undefined`). Add a `default` branch.

- 2020a54: Webhook payload value fields accept values Creem adds later. A refund's `reason`, a subscription's `status` and `collection_method`, a product's `billing_type`, every `mode`, and the other value fields are now typed as their known values or any other string (the new `OpenValue<Known>` type). The parser already passed such values through unchanged; the types now say so, instead of telling your handler that a value like a new refund reason can't happen.

  A `switch` over the known values of one of these fields is no longer exhaustive. A `never` exhaustiveness check (`const unhandled: never = reason`) no longer compiles, and neither does a function that returns from every case when its return type is declared or `noImplicitReturns` is on; add a `default` branch. With an inferred return type such a function compiles and its return type gains `undefined`. A handler that returns nothing still compiles without one, and a value added later then matches no case, so check those switches too:

  ```ts
  onRefundCreated: async ({ reason }) => {
    switch (reason) {
      case "duplicate":
      case "fraudulent":
        // ...
        break;
      default:
      // a reason Creem added after this version
    }
  };
  ```

  Comparisons with a known value still compile, and editors still suggest the known values. The flip side: a misspelled comparison (`reason === "duplicat"`) compiles too. The fields that identify an event or an object (`eventType`, `object`) stay closed. `@creem_io/better-auth` and `@creem_io/nextjs` re-export these types, so their webhook callback parameters change the same way; for `@creem_io/better-auth` this ships in the same major as `creem` 2.

### Patch Changes

- 89f348f: Prevent subscription webhooks from updating another product's subscription or a row already linked to a different Creem subscription.
- Updated dependencies [2020a54]
- Updated dependencies [2020a54]
- Updated dependencies [2020a54]
  - creem@2.0.0
  - @creem_io/webhook-types@2.0.0

## 2.0.5

### Patch Changes

- 8626f81: Bump creem SDK dependency to 1.13.0
- Updated dependencies [d7a4947]
  - creem@1.14.0

## 2.0.4

### Patch Changes

- 0277bec: Bump creem SDK dependency to 1.12.0
- Updated dependencies [690edab]
  - creem@1.13.0

## 2.0.3

### Patch Changes

- 6ac6c3d: Bump creem SDK dependency to 1.11.0

## 2.0.2

### Patch Changes

- d54c988: Bump creem SDK dependency to 1.10.1

## 2.0.1

### Patch Changes

- 4f836c7: Bump creem SDK dependency to 1.9.0

## 2.0.0

### Major Changes

- 374265d: Handle `subscription.scheduled_cancel` with an optional `onSubscriptionScheduledCancel` callback, persist the scheduled status and `cancelAtPeriodEnd`, and retain access only until the current period ends. Synchronize the cancellation flag when cancellation is undone or finalized.

  Ignore delayed scheduled-cancellation updates for subscriptions already stored as canceled or expired, including a terminal event received during the database update. Ignored `subscription.scheduled_cancel` events do not invoke `onSubscriptionScheduledCancel`.

  **Breaking changes:** Canceled subscriptions no longer grant access through `hasAccessGranted()`, including existing records. Upgrading does not replay revoke callbacks. New `subscription.canceled` deliveries invoke `onRevokeAccess` with the additional `subscription_canceled` reason before `onSubscriptionCanceled`.

  Follow the [1.x to 2.0 migration guide](https://docs.creem.io/code/sdks/better-auth/migration#upgrading-from-1-x) to update callbacks and exhaustive reason checks, reconcile existing entitlements, and verify the upgrade. No database schema migration is required; existing cancellation flags are not automatically backfilled.

- 0b9b661: Complete native Better Auth client inference and make checkout navigation explicit for 2.0.
  - Raise the Better Auth peer requirement to `^1.5.6` so native inferred endpoint declarations resolve correctly. Upgrade Better Auth alongside the plugin.
  - Checkout and portal now default to `redirect: false`. Add `redirect: true` to preserve automatic navigation, or navigate to the returned `data.url` yourself.
  - Billing and access endpoint failures use Better Auth `APIError`, keeping their existing HTTP statuses. Browser clients receive `data: null` and an error with `message` and `status`; direct `auth.api` calls throw. HTTP error bodies (including `asResponse: true`) use `message` instead of the previous `error` field. Failed access checks no longer return an indeterminate success payload.
  - Standard `createAuthClient` now infers successful responses and persisted Creem session fields. `createCreemAuthClient` remains exported but is deprecated; migrate to the standard client with `creemClient()` and narrow SDK ID/expanded object unions where needed. Dates received over HTTP remain serialized values.
  - The Better Auth transaction search endpoint returns `{ items, pagination }` directly instead of the SDK iterator envelope. Update raw/native callers from `data.result.items` and `data.result.pagination` to `data.items` and `data.pagination`. The standalone server helper is unchanged.
  - Preserve the full persistence opt-out: `persistSubscriptions: false` adds neither subscription models nor Creem user fields and skips their writes. Mirror it with `creemClient({ persistSubscriptions: false })` to get accurate session types.
  - Correct `schema` typing to accept physical model and column name mappings for existing plugin fields. Replace field definition objects with string column names. Overrides apply only with persistence enabled and no longer leak between plugin instances. Unchanged default schemas need no database migration; review any renamed columns against the existing database.

  See the 2.0 migration guide for upgrade examples and the related cancellation/access policy changes.

## 1.2.4

### Patch Changes

- 06a2b5a: Bump creem SDK dependency to 1.7.0

## 1.2.3

### Patch Changes

- a5b5cea: Bump creem SDK dependency to 1.6.2

## 1.2.2

### Patch Changes

- ccbf8a7: Make the central integration guides the source of truth, replace duplicated package documentation
  with concise quickstarts, and correct stale Better Auth examples and webhook paths. Align Next.js
  checkout custom fields with the SDK request type, forward checkout idempotency keys, and add
  behavior coverage for both.

## 1.2.1

### Patch Changes

- 3cf0b89: Include consistent MIT licensing, repository metadata, release documentation,
  and explicit workspace dependency references in published package artifacts,
  and make dual CommonJS/ESM type entrypoints resolve to their matching declaration
  format.
- 8e0f6af: Bump creem SDK dependency to 1.6.1

## 1.2.0

### Minor Changes

- 6ff2fb1: Pass the Better Auth endpoint context to webhook callbacks as their second argument.

## 1.1.4

### Patch Changes

- c3be179: Bump creem SDK dependency to 1.6.0

## 1.1.3

### Patch Changes

- bb581ac: Bump creem SDK dependency to 1.5.3

## 1.1.2

### Patch Changes

- a979bc4: Bump creem SDK dependency to 1.5.1

## 1.1.1

### Patch Changes

- 29a4834: Await user-facing webhook callbacks so async work completes on serverless

  User-facing callbacks (`onCheckoutCompleted`, `onSubscriptionActive`, `onGrantAccess`, `onRevokeAccess`, etc.) were invoked without `await`, causing returned Promises to be silently dropped on serverless runtimes (Cloudflare Workers, Vercel Edge) where the worker terminates before async DB writes / API calls complete. Callback signatures in `CreemOptions` are widened from `=> void` to `=> void | Promise<void>` to match the JSDoc examples (which already showed `async` callbacks).

  Credit: original fix by @nirgn975 in armitage-labs/creem-betterauth#20.

### Features

- Added support of new creem SDK version ([#19](https://github.com/armitage-labs/creem-betterauth/issues/19)) ([fa0661f](https://github.com/armitage-labs/creem-betterauth/commit/fa0661f6b241ddbac186927fdf94dc29a3c99194))

## [1.0.2](https://github.com/armitage-labs/creem-betterauth/compare/v1.0.1...v1.0.2) (2026-03-06)

### Bug Fixes

- move creem SDK from peerDependencies to dependencies ([edef72c](https://github.com/armitage-labs/creem-betterauth/commit/edef72cb7203410b228201ffe529a2bfe4470126))
- update lockfile for creem as regular dependency ([13a51fd](https://github.com/armitage-labs/creem-betterauth/commit/13a51fd8abb5342063375ac86037d1e9dcd5cf23))

## [1.0.1](https://github.com/armitage-labs/creem-betterauth/compare/v1.0.0...v1.0.1) (2026-03-06)

### Bug Fixes

- **ci:** update npm for trusted publishing OIDC support ([6461d98](https://github.com/armitage-labs/creem-betterauth/commit/6461d98bacd7cd0e8c7f13066e70149d427ca6df))

# [1.0.0](https://github.com/armitage-labs/creem-betterauth/compare/v0.0.12...v1.0.0) (2026-03-06)

### Bug Fixes

- align tests with main branch changes ([318eccc](https://github.com/armitage-labs/creem-betterauth/commit/318eccc8a4469e837a67bfba5a30574848e60960))
- align tests with structured logging changes ([34f315e](https://github.com/armitage-labs/creem-betterauth/commit/34f315e14e9273d4afbf8ece379c0103a6cb9e39))
- **ci:** approve build scripts for transitive dependencies ([d55def2](https://github.com/armitage-labs/creem-betterauth/commit/d55def2092948e7b8eb81f5d035dce54a79b068f))
- **ci:** bump Node to 22.x for semantic-release ([7aa4ae2](https://github.com/armitage-labs/creem-betterauth/commit/7aa4ae22cd4d7c66d78f216da85580fc9ae42e83))
- **ci:** replace pnpm pack --dry-run with pnpm pack ([9e88f91](https://github.com/armitage-labs/creem-betterauth/commit/9e88f91d88205d02c970c8519956c768f2db72c3))
- linter issue ([033ffb2](https://github.com/armitage-labs/creem-betterauth/commit/033ffb21928ef9c1960314cde7558cd630b0e6dc))

### Features

- add Prettier for consistent code formatting ([3989ed4](https://github.com/armitage-labs/creem-betterauth/commit/3989ed4574bd61dd67b82bb9b8b762830b650923))
- add Prettier for consistent code formatting ([#15](https://github.com/armitage-labs/creem-betterauth/issues/15)) ([fa9b16b](https://github.com/armitage-labs/creem-betterauth/commit/fa9b16b74938f5f4ce57fdce75bc29d02859b8a2))
- add structured logging, fix subscription status mapping, clean up JSDoc ([9f4103d](https://github.com/armitage-labs/creem-betterauth/commit/9f4103d93d4be7e249f78ffd04b33007a02ab878))
- add unit and integration tests with vitest ([720f03f](https://github.com/armitage-labs/creem-betterauth/commit/720f03fba89c008e9e5846057ed6520edfb3ab88))
- add unit and integration tests with vitest ([#16](https://github.com/armitage-labs/creem-betterauth/issues/16)) ([1839089](https://github.com/armitage-labs/creem-betterauth/commit/18390898eff0e7b4c207e6bf9db284c533ba1310))
- bug fixes and adjustments ([bd59973](https://github.com/armitage-labs/creem-betterauth/commit/bd5997399458530bae8c9b932d59d3c8229fcbac))
- example app added ([595a212](https://github.com/armitage-labs/creem-betterauth/commit/595a212ab869f6227f80d8ed489c3d8606f5a4c4))
- migrate to Creem SDK v1 namespaced API ([26a84c5](https://github.com/armitage-labs/creem-betterauth/commit/26a84c55b2e7d7bad620f094945cf2e1501b1f04))
- structured logging, example app, bug fixes, and docs overhaul ([#17](https://github.com/armitage-labs/creem-betterauth/issues/17)) ([69b9592](https://github.com/armitage-labs/creem-betterauth/commit/69b95928be0d5fdc94a3c7e3a649f57d5c10b6a8))
- Trial abuse prevention enhancements ([ed73dde](https://github.com/armitage-labs/creem-betterauth/commit/ed73dde02b7b92494b7c1ede3717e93888a2bf06))
- update plugin to use new SDK version ([9f38d65](https://github.com/armitage-labs/creem-betterauth/commit/9f38d6531d93df703d8a3ebbdce386df80dda24d))

### BREAKING CHANGES

- Updated from Creem SDK v0.4.x to v1.3.x

API migration:

- creem.createCheckout() → creem.checkouts.create()
- creem.retrieveSubscription() → creem.subscriptions.get()
- creem.cancelSubscription() → creem.subscriptions.cancel()
- creem.searchTransactions() → creem.transactions.search()
- Portal: raw fetch → creem.customers.generateBillingLinks()

Other changes:

- API key now passed in constructor instead of per-request xApiKey
- Flattened checkout request params (no more createCheckoutRequest wrapper)
- Positional params for transactions.search()
- Bumped version to 0.1.0

# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Improved developer experience: Plugin now logs a warning instead of throwing a fatal error when Creem API key is missing during initialization
- API endpoints (`createCheckout`, `createPortal`, `cancelSubscription`, `retrieveSubscription`, `searchTransactions`) now return clear error messages when called without an API key configured
- Projects can now run without a Creem API key until Creem functionality is actually used, improving developer velocity
- Replaced duplicate `Subscription` interface across 4 files with shared `SubscriptionRecord` in `types.ts`
- Removed unused `baseUrl` option from `CreemOptions`
- Structured logging: all log messages use Better Auth's logger with `[creem]` prefix instead of `console.error`

### Fixed

- Client plugin missing `pathMethods` for `cancel-subscription`, `retrieve-subscription`, and `search-transactions` endpoints (caused 404 errors when called from the client)
- `has-active-subscription` endpoint now checks `past_due` status for period-end grace access
- `has-active-subscription` endpoint no longer leaks internal error messages in 500 responses
- `createCheckout` server utility now throws an error instead of returning empty string when Creem API returns no checkout URL
- Fixed JSDoc import path from `"./lib/creem-betterauth"` to `"@creem_io/better-auth"`

### Added

- Initial release of `@creem_io/better-auth`
- Better Auth plugin for Creem payment integration
- Client-side methods for checkout, portal, subscriptions, and transactions
- Server-side utilities for direct API access
- Database persistence mode for fast access checks
- API mode for database-free operation
- Webhook handlers with signature verification
- Comprehensive TypeScript types and JSDoc documentation
- Enhanced client wrapper for cleaner type hints
- Dual-mode support (database vs API)
- Access control handlers (onGrantAccess, onRevokeAccess)
- 183 unit and integration tests with Vitest
- Runnable Next.js example app in `examples/nextjs/`
- pnpm workspace support for local development

## [0.0.1] - 2024-11-05

### Added

- Initial release
