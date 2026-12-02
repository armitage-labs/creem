---
"creem": minor
---

Regenerate the SDK from the live Creem API contract.

- `subscriptions.endTrial({ id })` ends a subscription's trial now and charges the full price of the first billing period to the saved payment method. The subscription becomes `active` when the payment succeeds; a declined payment leaves the trial as it was.
