---
"@creem_io/cli": patch
---

`creem splits create` now refuses a fractional recipient share before sending the request. The API only accepts whole percentages from 1 to 100.
