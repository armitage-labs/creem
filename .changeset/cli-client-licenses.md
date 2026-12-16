---
"@creem_io/cli": minor
---

Add `creem client-licenses activate`, `validate` and `deactivate`. They check a license with the key alone, as your app does, so you can test a product with client access turned on.

- `licenses validate` no longer needs `--instance-id`. Leave it out to validate the key alone.
- `checkouts create` and `subscriptions upgrade` accept `productExternalId` in `--data`, instead of `--product`. The items of `subscriptions update` accept it instead of `productId`.
- `customers billing` accepts `subscriptionId` in `--data`, to open one subscription in the customer portal.
