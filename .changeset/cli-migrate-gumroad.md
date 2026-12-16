---
"@creem_io/cli": minor
---

Add `creem migrate gumroad`. It copies a Gumroad catalog into CREEM: one-time products and memberships without tiers, pay-what-you-want prices, uploaded files and offer codes. It reads Gumroad with GET requests only. Products with variants, tiered memberships, bundles and physical products are skipped, each with a reason in the plan. The access token (`--gumroad-token` or `GUMROAD_ACCESS_TOKEN`) is sent only to Gumroad.
