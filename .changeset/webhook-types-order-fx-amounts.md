---
"@creem_io/webhook-types": minor
---

`OrderEntity` has the new `fx_tax_amount`, `fx_discount_amount`, `fx_amount_due` and `fx_amount_paid`: the amounts the buyer was charged, in `fx_currency`, when that differs from `currency`.

Since December 16, 2026 the API sends `tax_amount`, `discount_amount`, `amount_due` and `amount_paid` in `currency`, the currency of the product price. Before, they were in `fx_currency` on these orders. If your webhook handler reads them as the amount the buyer was charged, switch to the `fx_` fields.
