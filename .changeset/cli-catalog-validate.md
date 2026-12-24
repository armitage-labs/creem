---
"@creem_io/cli": minor
---

`creem catalog validate` now checks a catalog file (`creem.catalog.json`) against your store and shows what applying it would change: each entry is reported as `create`, `update` (with the changed fields) or `unchanged`, and nothing is written. A file with a misspelt field, a missing `external_id` or a key used twice is refused before any request (exit 2); an entry CREEM refuses exits 8. `--json` prints the report. `creem catalog validate --data` still checks a raw batch of writes.
