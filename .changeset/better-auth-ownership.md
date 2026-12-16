---
"@creem_io/better-auth": patch
---

Security: the plugin's endpoints now act only on the signed-in user's own customer and subscriptions.

- Users can no longer set `creemCustomerId` and `hadTrial` through sign-up or `updateUser`. Only the webhook handler writes them.
- `createPortal` and `searchTransactions` return `403` for a `customerId` other than the user's stored one, and `400` when the user has none. `searchTransactions` therefore no longer works with `persistSubscriptions: false`; use the helper from `@creem_io/better-auth/server`.
- `cancelSubscription` and `retrieveSubscription` return `404` for a subscription that is neither stored for the user nor has their user ID as `referenceId` metadata. They now also act on the subscription you name; before, a stored one took precedence over the `id`.

After upgrading, check the `creemCustomerId` values already stored: compare them with the user's `creem_subscription` records, or with the customer's email in Creem.
