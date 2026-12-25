---
"@creem_io/better-auth": patch
---

Store the new product when a subscription changes plan. Subscription webhooks now update `productId` on the `creem_subscription` record, so `hasAccessGranted` and `getActiveSubscriptions` no longer return the previous plan's product.
