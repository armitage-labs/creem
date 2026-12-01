---
"@creem_io/cli": minor
---

`creem catalog promote` covers product groups and discounts, as the API does since it promotes them. `--select` takes `product-groups=` and `discounts=` next to `meters=` and `products=`. In a terminal, a keyless product group is paired through the groups' own writes (it was read as a meter before), and so is a `possible_rename`, including a renamed group whose create is refused because its live namesake still holds its products (`product_already_grouped`); `--yes` stops on it. `creem catalog link` and `unlink` take `--kind product-group`. Discounts are matched by their code, so they never need a key; a live discount's key that its test discount lacks is a `live_external_id_not_in_test` conflict. An expired test discount live has no code for (`not_written` `expired_not_in_live`) no longer makes the exit code 4.
