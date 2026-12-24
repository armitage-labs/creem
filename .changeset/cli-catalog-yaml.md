---
"@creem_io/cli": minor
---

The catalog file can be YAML. `creem catalog init --file creem.catalog.yaml` writes it, and `creem catalog validate` and `creem catalog apply` read `creem.catalog.yaml` or `.yml` with the same checks as the JSON file. The file `init` writes names the JSON Schema in its first line, so editors with YAML support complete field names. A YAML syntax error or a key written twice in one entry is refused with its line before any request.
