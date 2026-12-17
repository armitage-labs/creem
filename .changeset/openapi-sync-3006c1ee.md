---
"creem": minor
---

Orders charged in another currency than the product price now separate the two currencies. This follows a change in the API that has been live since December 16, 2026 and applies to every SDK version.

- `taxAmount`, `discountAmount`, `amountDue` and `amountPaid` on an order are now in `currency`, the currency of the product price. Before, they were in `fxCurrency` on these orders. If your code reads them as the amount the buyer was charged, switch to the new fields below.
- The new `fxTaxAmount`, `fxDiscountAmount`, `fxAmountDue` and `fxAmountPaid` hold the amounts the buyer was charged, in `fxCurrency`.
- Orders charged in the product's currency are unchanged and have none of the `fx` fields.

The order on checkouts, on `customers.getOrders()` and in the checkout, refund and dispute webhooks changes this way. A refund's `refundAmount` stays in the currency the buyer was charged in, so compare it with `transaction.amountPaid` and not with `order.amountPaid`.
