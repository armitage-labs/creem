---
"@creem_io/cli": minor
---

`creem migrate stripe` now copies product groups and discounts too.

- A Stripe product with two or more copied recurring prices becomes a Creem product group keyed by its product id (`prod_…`), with upgrades enabled. Its products are ordered by billing period, shortest first, then by price; one-time, skipped and archived prices aren't in it. A product already in another group fails the group with `product_already_grouped`.
- Every active promotion code becomes a Creem discount with its code, keyed by its id (`promo_…`); a coupon without promotion codes becomes one discount keyed by the coupon id, and the report of the run names the code Creem generates. Percentages, USD and EUR amounts (on products in the same currency), durations, the redemptions left, the earlier of the coupon's and the code's expiry, and `applies_to` (as the Creem products copied from those Stripe products) carry over. 100% off forever becomes repeating for 1200 months, as Creem asks. A coupon-wide limit shared by several codes is given to each, with a `shared_redemption_limit` warning.
- Promotion codes with restrictions (first-time customers, a minimum amount, one customer), inactive codes, invalid or used-up coupons, other currencies, codes over 14 characters and coupon ids that aren't valid keys are skipped, each with its reason. Every coupon and promotion code appears in the report.
- The restricted key now needs read access to Coupons and Promotion Codes as well; when it can't read them, nothing is written (exit 4).
- Unkeyed Creem product groups with the same name, and unkeyed discounts with the same code, are proposed for adoption like products and meters. Adoption proposals can now be for product groups (`kind` `product_group`), and report items can name the Stripe coupon of a promotion code (`source.coupon_id`). Keyed groups and discounts whose Stripe object is gone are reported with an `orphaned` warning and left as they are.
