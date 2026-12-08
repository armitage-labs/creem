---
"@creem_io/cli": patch
---

Fix `creem splits create` rejecting valid fractional percentages that sum to 100% due to floating-point rounding.
