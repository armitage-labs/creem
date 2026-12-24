---
"@creem_io/cli": minor
---

Add `creem catalog apply`, which writes a catalog file (`creem.catalog.json`) to your store. It runs the same check as `creem catalog validate`, then writes only the entries that are new or changed, in dependency order (meters, products, product groups, discounts). It asks before writing in a terminal and needs `--yes` elsewhere, writes nothing when the check refuses an entry or when the catalog changed since the check, and never archives or deletes. `--dry-run` only checks. Also fixes a write being blocked when a failed item of another kind had the same key.
