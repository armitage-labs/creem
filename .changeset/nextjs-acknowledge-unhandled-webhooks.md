---
"@creem_io/nextjs": patch
---

Acknowledge signed webhook event types that `@creem_io/nextjs` does not handle (such as `credits.*` or `marketplace.grant.requested`) with HTTP `200` without calling any callbacks. Previously, `Webhook()` returned `500` when `parseWebhookEvent` rejected an unfamiliar entity kind and `400 Unknown event type` when an unhandled event reached the `switch` default, causing CREEM to retry those deliveries.
