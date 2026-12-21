---
"@creem_io/cli": minor
---

Add `creem migrate dodo`, which copies a Dodo Payments catalog into CREEM: meters, products with their usage prices, license-key and file entitlements, product collections as product groups, and discount codes. It reads Dodo Payments with `GET` requests only, using `--dodo-api-key` or `DODO_PAYMENTS_API_KEY` and `--dodo-mode test|live` (default `live`), and plans, checks and writes like the other migrators. `--include-archived` also writes archived products, archived.
