---
"@creem_io/cli": minor
---

Add `--product-external-id <key>` to `creem checkouts create` and `creem subscriptions upgrade`. It names the product by its own key (`external_id`) instead of its id, so the same command works in test and live. Pass it or `--product`, not both. `productExternalId` in `--data` keeps working.
