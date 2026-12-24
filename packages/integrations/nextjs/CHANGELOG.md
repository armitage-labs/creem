# Changelog

## 0.7.3

### Patch Changes

- 37aad0f: Bump creem SDK dependency to 2.7.0

## 0.7.2

### Patch Changes

- 5f70256: Bump creem SDK dependency to 2.6.0

## 0.7.1

### Patch Changes

- 9c4e2f0: Bump creem SDK dependency to 2.5.0

## 0.7.0

### Minor Changes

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

- Updated dependencies [2020a54]
- Updated dependencies [2020a54]
- Updated dependencies [2020a54]
  - creem@2.0.0
  - @creem_io/webhook-types@2.0.0

## 0.6.5

### Patch Changes

- 8626f81: Bump creem SDK dependency to 1.13.0
- Updated dependencies [d7a4947]
  - creem@1.14.0

## 0.6.4

### Patch Changes

- 0277bec: Bump creem SDK dependency to 1.12.0
- Updated dependencies [690edab]
  - creem@1.13.0

## 0.6.3

### Patch Changes

- 6ac6c3d: Bump creem SDK dependency to 1.11.0

## 0.6.2

### Patch Changes

- d54c988: Bump creem SDK dependency to 1.10.1

## 0.6.1

### Patch Changes

- 4f836c7: Bump creem SDK dependency to 1.9.0

## 0.6.0

### Minor Changes

- a7f000c: Invoke `onRevokeAccess` with reason `subscription_canceled` when a `subscription.canceled` webhook arrives, before `onSubscriptionCanceled`. Scheduled cancellation events continue to leave access unchanged.

  Previously, cancellation only called `onSubscriptionCanceled`. Existing `onRevokeAccess` handlers now also receive cancellation events. When upgrading, update exhaustive reason checks to handle `subscription_canceled`. If both callbacks revoke access, consolidate that logic in `onRevokeAccess` or ensure the operation is idempotent.

  Both callbacks remain optional. The adapter awaits revocation before calling `onSubscriptionCanceled`; a failed revoke callback returns an error for retry before the event-specific callback runs.

### Patch Changes

- b1a840e: Clarify webhook event names, access reasons, field casing, timestamps, checkout amounts, and metadata in the Next.js guide. Document optional checkout orders in callback JSDoc and link to the guide from the package README.

## 0.5.7

### Patch Changes

- 06a2b5a: Bump creem SDK dependency to 1.7.0

## 0.5.6

### Patch Changes

- a5b5cea: Bump creem SDK dependency to 1.6.2

## 0.5.5

### Patch Changes

- ccbf8a7: Make the central integration guides the source of truth, replace duplicated package documentation
  with concise quickstarts, and correct stale Better Auth examples and webhook paths. Align Next.js
  checkout custom fields with the SDK request type, forward checkout idempotency keys, and add
  behavior coverage for both.

## 0.5.4

### Patch Changes

- 3cf0b89: Include consistent MIT licensing, repository metadata, release documentation,
  and explicit workspace dependency references in published package artifacts,
  and make dual CommonJS/ESM type entrypoints resolve to their matching declaration
  format.
- 8e0f6af: Bump creem SDK dependency to 1.6.1

## 0.5.3

### Patch Changes

- c3be179: Bump creem SDK dependency to 1.6.0

## 0.5.2

### Patch Changes

- bb581ac: Bump creem SDK dependency to 1.5.3

## 0.5.1

### Patch Changes

- a979bc4: Bump creem SDK dependency to 1.5.1

All notable changes to this project will be documented in this file.

## [0.5.1] - 2026-06-04

### Added

- Handle the `subscription.scheduled_cancel` webhook event with a new `onSubscriptionScheduledCancel` callback. Previously this event fell through to the default branch and the route responded with `400 Unknown event type`.

### Fixed

- Clarified `onRevokeAccess` documentation: access is revoked for `paused` and `expired` subscriptions only.

## [0.5.0] - 2025-01-27

### Added

- `checkoutPath` prop to `<CreemCheckout />` for custom API route paths (default: `/checkout`)
- `portalPath` prop to `<CreemPortal />` for custom API route paths (default: `/portal`)
- `customFields` prop to `<CreemCheckout />` for passing custom fields to checkout

### Changed

- Upgraded Creem SDK to v1.3.6+ with new API methods
- Updated SDK initialization to use `serverIdx` instead of `serverURL`
- Changed checkout API from `createCheckout` to `checkouts.create`
- Changed portal API from `createBillingPortalSession` to `customers.createBillingPortalSession`
- Fixed type: `customField` renamed to `customFields` to match SDK

### Fixed

- Example imports now use correct package name `@creem_io/nextjs`

## [0.4.0] - 2025-01-26

### Added

- Initial public release
- `<CreemCheckout />` client component for checkout flows
- `<CreemPortal />` client component for customer portal
- `Checkout()` server function for handling checkout API routes
- `Portal()` server function for handling portal API routes
- `Webhook()` server function for handling webhooks with signature verification
- Access management helpers: `onGrantAccess` and `onRevokeAccess` callbacks
- Full TypeScript support with comprehensive types
