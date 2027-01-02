---
"@creem_io/cli": patch
---

Clamp discount `maxRedemptions` to Creem's `redeemCount` when updating or adopting discounts in `creem migrate polar`, `creem migrate dodo`, and `creem migrate gumroad`, emitting the `discount_redemptions_exhausted` warning instead of failing with HTTP 409 `max_redemptions_below_redeemed` once combined redemptions reach the source limit.
