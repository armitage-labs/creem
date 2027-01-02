---
"@creem_io/cli": patch
---

Convert product `custom_fields` to the request shape in `creem catalog init` by mapping `text.minimum_length` to `text.min_length` and omitting response-only `value` fields and empty config objects, so generated catalog files pass `creem catalog validate`, `creem catalog apply`, and the JSON Schema.
