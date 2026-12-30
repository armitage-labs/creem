---
"@creem_io/better-auth": patch
---

Webhooks that fail are now retried. The webhook route answered HTTP 200 even when it rejected or failed to process an event, so CREEM treated the event as delivered and it was lost.

- The route returns `500` when a callback throws or a database write fails, and `400` for an invalid signature. Database errors were only logged before.
- Your callbacks can now run more than once for the same event, so make sure they are idempotent. They still run when a database write fails.
- Event types the plugin does not handle, such as `credits.granted`, are acknowledged with `200`.
- A late retry no longer reopens a canceled subscription or calls `onGrantAccess` for it, and a repeated `checkout.completed` no longer resets a stored subscription's status, period or product.

After upgrading, check your endpoint's deliveries in the CREEM dashboard. Failures that were hidden until now, such as a missing `creem_subscription` table, show up there.
