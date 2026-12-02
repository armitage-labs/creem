---
"@creem_io/cli": minor
---

`creem catalog revision` prints the store's catalog revision. Product and meter writes (`products create`, `update` and `archive`, `meters create`, `update`, `archive` and `unarchive`) take `--if-match`. The CLI moves to the SDK's new `{ headers, result }` answers of these methods; its commands, flags and JSON output don't change.
