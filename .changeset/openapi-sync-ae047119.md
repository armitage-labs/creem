---
"creem": minor
---

Regenerate the SDK from the live Creem API contract.

- `clientLicenses.activate()`, `clientLicenses.validate()` and `clientLicenses.deactivate()` check a license with the key alone, for apps that cannot keep an API key secret. They only answer for products with client access turned on in the dashboard.
- `checkouts.create()`, `subscriptions.upgrade()` and the items of `subscriptions.update()` accept `productExternalId` instead of `productId`. For the first two, send exactly one of them; `productId` is now optional in their request types.
- `customers.generateBillingLinks()` accepts `subscriptionId` to open one subscription in the customer portal, and returns `expiresAt`.
- `licenses.validate()` no longer needs `instanceId`. Leave it out to validate the key alone.
- `transactions.refund()` also returns `transactionId`, `amount` and `currency`.
- The SDK now refuses a fractional split share (`recipients[].amount`) before it sends the request. The API only ever accepted whole percentages, and the type stays `number`.
