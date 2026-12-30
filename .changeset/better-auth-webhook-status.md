---
"@creem_io/better-auth": patch
---

Webhooks that fail are now retried. The webhook route answered HTTP 200 even when it rejected or failed to process an event, so CREEM treated the event as delivered and it was lost.

**Before you upgrade:** make sure your callbacks are idempotent. CREEM delivers a failed event up to five times, and your callbacks run each time, also when only the plugin's database write failed. If you never created the `creem_subscription` table, every subscription checkout and subscription event now fails and is repeated. Create the table, or set `persistSubscriptions: false`.

- The route returns `500` when a callback throws or a database write fails, and `400` for an invalid signature. Database errors were only logged before.
- Late events no longer bring back an outdated state. The plugin checks the subscription's current status with CREEM, and skips the callbacks of an event that no longer applies.
- `onGrantAccess` no longer runs for a payment on a canceled, expired or paused subscription, and `onRevokeAccess` no longer runs for an expiry when the subscription was already renewed.
- A repeated `checkout.completed` no longer resets a stored subscription's status, period or product.
- Event types the plugin does not handle, such as `credits.granted`, are acknowledged with `200`.
