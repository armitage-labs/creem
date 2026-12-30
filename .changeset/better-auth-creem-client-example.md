---
"@creem_io/better-auth": patch
---

Fix the `createCreemClient()` example shown in editors. It still passed the subscription ID as a plain string, which `creem` 2 rejects.
