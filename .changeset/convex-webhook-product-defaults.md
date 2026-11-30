---
"@creem_io/convex": patch
---

A resent webhook whose expanded product predates `external_id` and `metadata` is mirrored again. creem 2.1's types require both keys, and Creem resends an event with the body it recorded, so such an event passed its signature check and was then refused with HTTP 400. After the signature check, the webhook route now gives a product without those keys both as `null`, and so does `parseGeneratedWebhookEvent`. The price label split behind the cards' split price is now a single linear scan, with the same results.
