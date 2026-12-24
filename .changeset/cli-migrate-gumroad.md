---
"@creem_io/cli": minor
---

Add `creem migrate gumroad`. It copies a Gumroad catalog into CREEM: one-time products and memberships, one product per option of a product with one variant category, one subscription per tier and billing interval of a tiered membership (in one product group), pay-what-you-want prices, the uploaded files each option's buyers get, and offer codes (on memberships only with `--include-membership-codes`, since Gumroad's API doesn't return a code's duration). It reads Gumroad with GET requests only, including the Variants API for the variant IDs. Products with two or more variant categories, options that can't be matched to their variant IDs, bundles and physical products are skipped, each with a reason in the plan. The access token (`--gumroad-token` or `GUMROAD_ACCESS_TOKEN`) is sent only to Gumroad.
