---
"@creem_io/cli": patch
---

Recalculate `report.summary` after refusing missing references in `creem catalog validate` and `creem catalog apply`, so `summary.failed`, table output, and GitHub Action outputs reflect refused entries.
