---
"@creem_io/convex": patch
---

A resent webhook whose expanded product predates `external_id` and `metadata` is mirrored again. creem 2.1's types require both keys, and Creem resends an event with the body it recorded, so such an event passed its signature check and was then refused with HTTP 400. After the signature check, the webhook route now gives the event's expanded products without those keys both as `null` (the event object's `product`, its `subscription.product`, its `checkout.product` and `checkout.subscription.product`), and so does `parseGeneratedWebhookEvent`. An event type this version doesn't know is parsed by the SDK as sent, with nothing filled, so its `raw` is the signed body. Metadata and other objects are left as sent, and the filled event is validated as parsed rather than written back to JSON, so every value (such as `-0`) stays as sent. The price label split behind the cards' split price is now a single linear scan, with the same results.
