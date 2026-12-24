---
"@creem_io/cli": minor
---

Add a JSON Schema for `creem.catalog.json`, so your editor completes field names and marks fields the API does not have. `creem catalog init` now writes a `$schema` line at the top of the file that points to it. In a file you already have, add `"$schema": "https://unpkg.com/@creem_io/cli/schemas/creem.catalog.schema.json"` as the first key. `creem catalog validate` and `creem catalog apply` accept the line and ignore it.
