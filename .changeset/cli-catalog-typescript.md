---
"@creem_io/cli": minor
---

`creem catalog validate` and `creem catalog apply` now also read a TypeScript or JavaScript catalog file (`creem.catalog.ts`, `.mts`, `.js`, `.mjs`) whose default export is the catalog. The new `@creem_io/cli/catalog` entry exports `defineCatalog` and the entry types, so your editor completes field names and marks a field the API does not have. The exported object goes through the same checks as `creem.catalog.json`. When a directory has more than one catalog file, the commands ask for `--file`. `creem catalog init` still writes JSON.
