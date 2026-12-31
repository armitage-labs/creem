---
"@creem_io/better-auth": patch
---

Signed-in users now check out with their own email, and `referenceId` and `skipTrial` in checkout metadata are set by the plugin only. `checkout.completed` links a customer to a user only when the checkout email matches the user's email.
