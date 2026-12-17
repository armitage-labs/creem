---
"@creem_io/convex": patch
---

Refunds of a purchase paid in another currency than the product price take back the right number of credits again. Since December 16, 2026 the API reports the order's `amount_paid` in the product's currency, while the refund stays in the currency the buyer was charged in. The component compared the two, so a partial refund could take back all credits and a full refund could take back none. It now compares the refund with the transaction, which is in the same currency.

This affects products with a `creditGrant` whose `refundBehavior` is `"revoke_on_full_refund"` (the default) or `"prorate"`. Check the credits of customers who got a refund for such a purchase since then.
