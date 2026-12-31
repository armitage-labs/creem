---
"@creem_io/better-auth": patch
---

Webhooks that fail are now retried. The webhook route answered HTTP 200 even when it rejected or failed to process an event, so CREEM treated the event as delivered and it was lost.

**Before you upgrade:**

- Make sure your callbacks are idempotent. CREEM delivers a failed event up to five times, and callbacks can run each time, also when only the plugin's database write failed.
- Check how `onGrantAccess` and `onRevokeAccess` store access. Earlier versions of the docs used one entry per user and product. If a customer cancels and buys the same product again, a retried cancellation can then remove the access of the new subscription. Store access per subscription (`id`) instead, and let a user in while any of their subscriptions is enabled.
- Make sure the plugin's schema is applied: the `creem_subscription` table and the `creemCustomerId` and `hadTrial` columns of the user table. Without it, checkouts (one-time purchases too) and subscription events now fail and are repeated. If you do not need it, set `persistSubscriptions: false`.
- If your API key has restricted scopes, add `subscriptions:read`. It lets the plugin recognize outdated events.

**What changed:**

- The route returns `500` when a callback throws or a database write fails, and `400` for an invalid signature. Database errors were only logged before.
- For events older than 10 seconds, the plugin asks CREEM for the subscription's current state. The stored subscription, `onGrantAccess` and `onRevokeAccess` follow that state, so a late retry does not bring back an outdated one. Event-specific callbacks still receive the event as it was sent.
- `onGrantAccess` no longer runs for a payment on a canceled, expired or paused subscription, and `onRevokeAccess` no longer runs for an expiry when the subscription was already renewed.
- A repeated `checkout.completed` no longer resets a stored subscription's status, period or product.
- Events that arrive after a cancellation no longer reopen the stored subscription. It also stays `canceled` when CREEM reports the end of its last period; before, it changed to `expired`.
- Event types the plugin does not handle, such as `credits.granted`, are acknowledged with `200`.
