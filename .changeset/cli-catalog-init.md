---
"@creem_io/cli": minor
---

Add `creem catalog init`, which writes your store's catalog to `creem.catalog.json`: one API request body per meter, product, product group and discount that has a key (`external_id`), with references by key. The command only reads the store. It never gives an item a key, and it lists every item and feature it left out with the reason.
