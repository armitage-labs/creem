---
"@creem_io/cli": minor
---

`creem catalog promote` covers product groups and discounts, as the API does since it promotes them. `--select` takes `product-groups=` and `discounts=` next to `meters=` and `products=`. In a terminal, a keyless product group is paired through the groups' own writes (it was read as a meter before), and so is a `possible_rename`, including one whose write a guard refused (a `conflict` with candidates, such as a product group's `product_already_grouped`). `--yes` stops on a possible rename until `--create <id>` decides it: create the item, or leave a refused one as it is. `creem catalog link` and `unlink` take `--kind product-group`. Discounts are matched by their code, so they never need a key; a live discount's key that its test discount lacks is a `live_external_id_not_in_test` conflict. An expired test discount live has no code for (`not_written` `expired_not_in_live`) no longer makes the exit code 4.
