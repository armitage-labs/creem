---
"@creem_io/convex": patch
---

Apply `discountCode` when creating a checkout. `creem.checkouts.create` and the generated `checkouts.create` accepted the code but never sent it to Creem, so customers reached the checkout without the discount.
