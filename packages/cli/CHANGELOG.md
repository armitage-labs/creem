# @creem_io/cli

## 0.18.1

### Patch Changes

- c883725: Truncate and pad the interactive TUI bottom bar by terminal display width in command, search, and confirm modes so wide characters, emoji, and long inputs do not overflow the terminal width.
- Updated dependencies [4a58a8c]
- Updated dependencies [0d9c0aa]
  - creem@2.8.0

## 0.18.0

### Minor Changes

- 620432c: Add `creem catalog apply`, which writes a catalog file (`creem.catalog.json`) to your store. It runs the same check as `creem catalog validate`, then writes only the entries that are new or changed, in dependency order (meters, products, product groups, discounts). It asks before writing in a terminal and needs `--yes` elsewhere, writes nothing when the check refuses an entry or when the catalog changed since the check, and never archives or deletes. `--dry-run` only checks. Also fixes a write being blocked when a failed item of another kind had the same key.
- 620432c: Add `creem catalog init`, which writes your store's catalog to `creem.catalog.json`: one API request body per meter, product, product group and discount that has a key (`external_id`), with references by key. The command only reads the store. It never gives an item a key, and it lists every item and feature it left out with the reason.
- 620432c: Add a JSON Schema for `creem.catalog.json`, so your editor completes field names and marks fields the API does not have. `creem catalog init` now writes a `$schema` line at the top of the file that points to it. In a file you already have, add `"$schema": "https://unpkg.com/@creem_io/cli/schemas/creem.catalog.schema.json"` as the first key. `creem catalog validate` and `creem catalog apply` accept the line and ignore it.
- 620432c: `creem catalog validate` and `creem catalog apply` now also read a TypeScript or JavaScript catalog file (`creem.catalog.ts`, `.mts`, `.js`, `.mjs`) whose default export is the catalog. The new `@creem_io/cli/catalog` entry exports `defineCatalog` and the entry types, so your editor completes field names and marks a field the API does not have. The exported object goes through the same checks as `creem.catalog.json`. When a directory has more than one catalog file, the commands ask for `--file`. `creem catalog init` still writes JSON.
- 620432c: `creem catalog validate` now checks a catalog file (`creem.catalog.json`) against your store and shows what applying it would change: each entry is reported as `create`, `update` (with the changed fields) or `unchanged`, and nothing is written. A file with a misspelt field, a missing `external_id` or a key used twice is refused before any request (exit 2); an entry CREEM refuses exits 8. `--json` prints the report. `creem catalog validate --data` still checks a raw batch of writes.
- 620432c: The catalog file can be YAML. `creem catalog init --file creem.catalog.yaml` writes it, and `creem catalog validate` and `creem catalog apply` read `creem.catalog.yaml` or `.yml` with the same checks as the JSON file. The file `init` writes names the JSON Schema in its first line, so editors with YAML support complete field names. A YAML syntax error or a key written twice in one entry is refused with its line before any request.
- 4cb4e25: Add `creem migrate dodo`, which copies a Dodo Payments catalog into CREEM: meters, products with their usage prices, license-key and file entitlements, product collections as product groups, and discount codes. It reads Dodo Payments with `GET` requests only, using `--dodo-api-key` or `DODO_PAYMENTS_API_KEY` and `--dodo-mode test|live` (default `live`), and plans, checks and writes like the other migrators. `--include-archived` also writes archived products, archived.
- b7c5e24: Add `creem migrate gumroad`. It copies a Gumroad catalog into CREEM: one-time products and memberships, one product per option of a product with one variant category, one subscription per tier and billing interval of a tiered membership (in one product group), pay-what-you-want prices, the uploaded files each option's buyers get, and offer codes (on memberships only with `--include-membership-codes`, since Gumroad's API doesn't return a code's duration). It reads Gumroad with GET requests only, including the Variants API for the variant IDs. Products with two or more variant categories, options that can't be matched to their variant IDs, bundles and physical products are skipped, each with a reason in the plan. The access token (`--gumroad-token` or `GUMROAD_ACCESS_TOKEN`) is sent only to Gumroad.

### Patch Changes

- e568a91: `creem migrate gumroad`: a run that changes a product's billing period no longer leaves the product off a repeating Creem discount. The period change takes the product off the discount first; the discount's update in the same run now puts it back, as the other migrators do. Before, it took a second run.
- 1f576ba: Show the API's message when a meter is refused. The meter endpoints nest their error (`{ "error": { "message": … } }`), and the CLI read only the top level, so `creem migrate` and other commands printed `validation_failed` with no reason.
- Updated dependencies [09bd459]
  - creem@2.7.0

## 0.17.0

### Minor Changes

- 3a90e15: `creem customers list` takes `--email <email>`: it lists the customers with exactly that email address (case-insensitive).

### Patch Changes

- Updated dependencies [3a90e15]
  - creem@2.6.0

## 0.16.0

### Minor Changes

- 6bb9d4b: Add `--product-external-id <key>` to `creem checkouts create` and `creem subscriptions upgrade`. It names the product by its own key (`external_id`) instead of its id, so the same command works in test and live. Pass it or `--product`, not both. `productExternalId` in `--data` keeps working.

## 0.15.1

### Patch Changes

- Updated dependencies [f916c94]
  - creem@2.5.0

## 0.15.0

### Minor Changes

- d7c8b33: Add `creem client-licenses activate`, `validate` and `deactivate`. They check a license with the key alone, as your app does, so you can test a product with client access turned on.
  - `licenses validate` no longer needs `--instance-id`. Leave it out to validate the key alone.
  - `checkouts create` and `subscriptions upgrade` accept `productExternalId` in `--data`, instead of `--product`. The items of `subscriptions update` accept it instead of `productId`.
  - `customers billing` accepts `subscriptionId` in `--data`, to open one subscription in the customer portal.

- ae02f52: Add `creem subscriptions end-trial <id>`. It ends a subscription's trial now and charges the full price of the first billing period to the saved payment method. It asks for confirmation before it charges; pass `--yes` to skip the prompt.

### Patch Changes

- 38ec592: Show the renewal cadence for subscriptions with custom billing periods in the terminal UI.
- 63af70f: `creem splits create` now refuses a fractional recipient share before sending the request. The API only accepts whole percentages from 1 to 100.
- 88b5d30: Accept fractional usage unit prices in `products create` and `products update` when supplied through `--data`.
- 3451a96: The interactive mode no longer drops emoji and other characters outside the Basic Multilingual Plane typed into search or command input, and backspace removes them whole.
- 856802c: Show the interval and count for custom recurring products in the terminal UI.
- Updated dependencies [ec334d9]
- Updated dependencies [e265df0]
- Updated dependencies [d7c8b33]
- Updated dependencies [ae02f52]
  - creem@2.4.0

## 0.14.0

### Minor Changes

- 608f47a: `creem catalog revision` prints the store's catalog revision. Product and meter writes (`products create`, `update` and `archive`, `meters create`, `update`, `archive` and `unarchive`) take `--if-match`. The CLI moves to the SDK's new `{ headers, result }` answers of these methods; its commands, flags and JSON output don't change.
- 608f47a: `creem catalog promote` covers product groups and discounts, as the API does since it promotes them. `--select` takes `product-groups=` and `discounts=` next to `meters=` and `products=`. In a terminal, a keyless product group is paired through the groups' own writes (it was read as a meter before), and so is a `possible_rename`, including one whose write a guard refused (a `conflict` with candidates, such as a product group's `product_already_grouped`). `--yes` stops on a possible rename until `--create <id>` decides it: create the item, or leave a refused one as it is. This applies to every kind: a meter or product whose create a guard refuses with a `409` and that has same-name live items now stops `--yes` and `--yes --force` before the real run too. `--yes --force` used to write the other items (`--yes` alone wrote nothing, as the check refused the item); pass `--create <id>` to keep that behaviour. With `--json`, such a stop answers `"run": null`. `creem catalog link` and `unlink` take `--kind product-group`. Discounts are matched by their code, so they never need a key; a live discount's key that its test discount lacks is a `live_external_id_not_in_test` conflict. An expired test discount live has no code for (`not_written` `expired_not_in_live`) no longer makes the exit code 4.

### Patch Changes

- 6d1c97e: `creem catalog promote`'s advice can always be followed. When `--yes` stops on possible renames, the hint gives one way past all of them: `--create` for each, or a `--select` that leaves every one of them out and names no other (it replaces a `--select` you sent, and what names an item it leaves out stays `blocked`; there is none when a kind would list more than the 1,000 ids Creem takes). Either way adds `--force`, unless it is set, when another refused item stays in the run; after `--data` it gives the `--data` to send instead (`"force": true`, or the select), since `--data` takes no `--select` or `--force`. After `--yes --create <refused id>`, the hint no longer sends you to a terminal to decide. A `403` for a missing `discounts:write` (or `meters:write`) names the `--select` of the kinds the key covers. In a terminal, a refused rename asks "Keep it as it is, or re-pair it", and the test key is asked for only when you pick a re-pair; a keyless product group whose same-name live group holds its products no longer offers to be created as a new live group, and its choices show even when the live key can't read live's groups. A group or discount blocked by a product whose write is refused says to fix that write first.
- Updated dependencies [608f47a]
  - creem@2.3.0

## 0.13.0

### Minor Changes

- 55674ee: `creem catalog revision` prints the store's catalog revision. Product and meter writes (`products create`, `update` and `archive`, `meters create`, `update`, `archive` and `unarchive`) take `--if-match`. The CLI moves to the SDK's new `{ headers, result }` answers of these methods; its commands, flags and JSON output don't change.
- ca8edca: Add `creem migrate paddle`, which copies a Paddle Billing catalog into Creem: each USD or EUR price becomes a product keyed by its Paddle price id, a product with two or more subscription prices becomes a product group, and discounts become discount codes. The Paddle API key (`--paddle-key` or `PADDLE_API_KEY`) stays on your machine; `--paddle-environment` picks sandbox or production, and `--include-archived` writes archived prices as archived products. Country prices, other currencies, unsupported billing cycles, tax modes Creem has no counterpart for, per-seat and API-only discounts and quantity limits are reported, never converted. A Paddle list that can't be read to its end writes nothing. Creem checks the plan with a dry run before anything is written, and a second run writes nothing when nothing changed.
- a1a4187: New `creem migrate polar` copies a Polar organization's catalog into a Creem store. You can run it again: every object is matched by its key.
  - It reads the organization with an organization access token (`--polar-token` or `POLAR_ACCESS_TOKEN`) from `--polar-server production` (the default) or `sandbox`. It only reads from Polar, and the token is never sent to Creem.
  - Every Creem object is keyed by its Polar id in `external_id`. A meter becomes a Creem meter: the top-level `name eq` clause of its filter becomes the event name and the other clauses become Creem filter clauses. A meter with nested clauses, or with no `name eq` clause, is skipped. Its unit label is Polar's custom label, or the meter's name, with a warning.
  - A product with a fixed or pay-what-you-want price in USD or EUR becomes a product. Its metered prices become usage prices on their meters, settled `postpaid`. When the store doesn't have postpaid usage billing, Creem refuses the product, none of it is written, and the plan says to ask Creem support. A legacy product with a monthly and a yearly price becomes one product per price, plus a product group keyed by the Polar product. License-key, note, meter-credit and downloadables benefits become features keyed by the benefit id. Polar's API doesn't let the migrator download files, so it uploads your own copies from `--polar-files-dir`, each checked against Polar's size and SHA-256; a file without a matching copy is skipped with its reason. A discount with a code becomes a discount with that code: percentage or fixed (USD or EUR), its duration, what is left of its redemption limit and its end date. A 100% discount forever becomes repeating for 1,200 billing cycles, because Creem has no 100% discount forever (`discount_forever_repeating`). A repeating duration in months becomes a count of billing cycles per product, the cycles that start within the months (rounded up: 3 months on a yearly product are 1 cycle); when the products need different counts, the discount keeps the largest group and the plan names the products it leaves out (`discount_products_narrowed`), also stored migrated products whose cycles don't give the count, and one whose products are all billed in weeks or days is skipped (`duration_unsupported`). A product you added to the discount in Creem stays, with a warning when its cycles don't give the count (`discount_product_kept`). When a new subscription product, or one whose billing period changes, isn't written, the discount isn't written either (`dependency_failed`); a new one-time product that isn't written is left out of it (`product_not_written`), unless none of its products was written. A redeemed discount keeps its count in Creem: when the count would change, it stays on the products the stored count fits and the others leave it (`discount_count_kept`); when none fits, its update fails (`discount_redeemed`) and no product leaves it. The products a stored discount loses leave it in an update of its own before any product is written, and a product whose billing period changes leaves every repeating discount stored in Creem the same way, whether or not the run migrates that discount; when Creem refuses that update, the period change isn't written (`dependency_failed`), when the product is the discount's last one the period change is held (`discount_last_product`, also with `--force`; when the run's own update moves the discount to other products, the hint says to run once with `--force` and then again), a 100% discount of 1,200 billing cycles (Creem's stand-in for 100% off forever) keeps its products as long as every one of them whose billing period changes is billed in months or years, and when the rest of the discount's update fails, the report names the products that left (`discount_products_removed`). It applies to the products it is limited to, or to every migrated product. A discount that starts later, has no code or has ended is skipped.
  - Seat-based and tiered prices, products with only metered prices, free subscriptions, other currencies and archived products are skipped, each with its reason. `--include-archived` writes archived products as archived. Discord, GitHub and other benefits are listed per product as not migrated. Customers, subscriptions, orders, issued license keys, checkout links and webhooks are not migrated.
  - It works like `creem migrate lemon-squeezy`: Creem checks the whole plan first (meters and products together with `POST /v1/catalog/validate`), every write runs as a dry run right before it, look-alike Creem products and discounts without a key are adopted only when you confirm, and the report and exit codes are the same. When the only items that stop a run are ones the migrator held itself (`discount_last_product`, `dependency_failed`), the message says so instead of naming them as Creem's refusals; the exit code stays `8`. The report has a new item kind, `meter`, and products list their feature keys in `features`.

- e572893: `creem migrate stripe` now copies product groups and discounts too.
  - A Stripe product with two or more copied recurring prices becomes a Creem product group keyed by its product id (`prod_…`), with upgrades enabled. Its products are ordered by billing period, shortest first (12 months and a year are the same period), then by price; one-time, skipped and archived prices aren't in it. A product already in another group fails the group with `product_already_grouped`. On a re-run, a member copied from one of the product's own prices that Stripe no longer groups leaves the group (`group_product_removed`), also one whose price isn't read (an archived price without `--include-archived`), by the Stripe product and price ids in its metadata; the merchant's own members stay, and upgrades are enabled again. A product whose name is shorter than 3 characters gets no group (`group_name_too_short`).
  - Every active promotion code becomes a Creem discount with its code, keyed by its id (`promo_…`); a coupon without promotion codes becomes one discount keyed by the coupon id, and the report of the run names the code Creem generates. Percentages, USD and EUR amounts (on products in the same currency), `once` and `forever`, the redemptions left, the earlier of the coupon's and the code's expiry, and `applies_to` (as the Creem products copied from those Stripe products) carry over. A repeating coupon's months become billing cycles, Creem's unit: per product, the cycles that start within the months (rounded up: 3 months on a yearly product are 1 cycle); when the products give different counts, the largest set with one count keeps the discount and the others are named in a `discount_products_narrowed` warning, also stored copied products whose cycles don't give the count, which a re-run takes off; a product you added stays, with a warning when its cycles don't give the count (`discount_product_kept`); and when only products billed by the day or week are left, the coupon is skipped (`duration_unsupported`). When a new product, or one whose billing period changes, isn't written, a repeating discount whose count was computed from it isn't written either (`dependency_failed`), unless it's a new one-time product, which never sets the count (the discount then leaves it out, unless none of its products was written); a `once` or `forever` discount is written on the products that were, and names the others (`product_not_written`). The products a stored discount loses leave it in an update of its own before any product is written, and a product whose billing period changes (also when a lookup key moves to a price with another interval) leaves every repeating discount stored in Creem the same way, whether or not the run migrates that coupon; when Creem refuses that update, the period change isn't written (`dependency_failed`), when the product is the discount's last one the period change is held (`discount_last_product`, also with `--force`; when the run's own update moves the discount to other products, the hint says to run once with `--force` and then again), a 100% discount of 1,200 billing cycles keeps its products as long as every one of them whose billing period changes is billed in months or years, and when the rest of the discount's update fails, the report names the products that left (`discount_products_removed`). A redeemed discount keeps its count in Creem: when the count would change, it stays on the products the stored count fits and the others leave it (`discount_count_kept`); when none fits, its update fails (`discount_redeemed`) and no product leaves it. 100% off forever becomes repeating for 1200 billing cycles, as Creem asks. Each code gets its own limit; when the limits of a coupon's codes add up to more than the coupon has left, they carry a `shared_redemption_limit` warning. A re-run never sends a limit below the redemptions the discount already has in Creem (`discount_redemptions_exhausted`), and names the products it keeps that Stripe doesn't apply the discount to in one `discount_product_kept` warning, with the products you added whose cycles don't give the count; a copied product in another currency that you added to a fixed discount stays too, and the currency warning names only the products the discount leaves out.
  - Promotion codes with restrictions (first-time customers, a minimum amount, one customer), inactive codes, invalid or used-up coupons, other currencies, codes over 14 characters and coupon ids that aren't valid keys are skipped, each with its reason. A coupon without promotion codes whose id is also another coupon's promotion code id fails, together with that code (`key_collision`), and neither is written. Every coupon and promotion code appears in the report.
  - For coupons and promotion codes, the restricted key needs read access to Coupons and Promotion Codes too; when it can't read them, nothing is written (exit 4).
  - Unkeyed Creem product groups with the same name, and unkeyed discounts with the same code, are proposed for adoption like products and meters. Adoption proposals can now be for product groups (`kind` `product_group`), and report items can name the Stripe coupon of a promotion code (`source.coupon_id`). Keyed groups and discounts whose Stripe object is gone, or whose promotion code or coupon is skipped while the Creem discount is still active, are reported with an `orphaned` warning and left as they are.

- c9df57c: New `creem migrate stripe` copies a Stripe account's Billing Meters and prices into a Creem store. You can run it again: every object is matched by its key.
  - It reads the account with a restricted key (`--stripe-key` or `STRIPE_API_KEY`) that can read Products, Prices and Billing Meters, and optionally Webhook Endpoints. It only reads from Stripe, through the official `stripe` SDK, and the key is never sent to Creem, printed or written to the report, also when a Stripe error message quotes it.
  - A Billing Meter with `sum` or `count` becomes a Creem meter keyed by its Stripe id, with the payload key as the aggregation property. Its unit label comes from the Stripe product of a metered price on it, or is the event name, with a warning. A `last` meter is skipped.
  - Each price in USD or EUR becomes one Creem product, keyed by its lookup key, or by the price id when the price has no lookup key or Creem doesn't take it as a key; the lookup key is then kept in `metadata.stripe_lookup_key` and the report lists the replacement. Two prices with one key (a lookup key that is another price's id) both fail with `key_collision` and neither is written. The name is the product's, plus the price's nickname or interval when more than one of its prices is copied, and the currency when two names would still be the same. Preset and custom billing periods, trial days, tax behavior and one-time customer-chosen amounts (as pay what you want) are copied, and the stored metadata is sent back merged with Stripe's product and price metadata, `stripe_product_id` and `stripe_price_id`.
  - Metered prices (their meter is still copied), legacy usage-record prices, tiered prices, `transform_quantity` prices, other currencies (with their USD or EUR currency options as a hint) and intervals outside Creem's bounds are skipped, each with its reason. Only active prices and products are read; `--include-archived` writes inactive ones as archived products. Customers, subscriptions, recorded usage and webhook endpoints are listed as not migrated.
  - It works like `creem migrate lemon-squeezy`: Creem checks the whole plan first, every write runs as a dry run right before it, and the report and exit codes are the same. Look-alike Creem products and meters without a key are adopted only when you confirm, in a terminal or with `--adopt`; `--create-new-unmatched` creates new ones for the proposals the other answers leave open. A migrated price whose lookup key changed in Stripe proposes moving the key to its Creem product, found by `metadata.stripe_price_id`. Adoption proposals can now be for meters too (`kind` `meter`).

### Patch Changes

- 8391702: `creem migrate lemon-squeezy` converts a repeating discount's months to Creem billing cycles. Lemon Squeezy counts `duration_in_months` in months ("years x 12" for a yearly subscription), while Creem's checkout counts billing cycles of the product bought, so a "3 months 20% off" code on a yearly variant was sent as three discounted yearly charges. Per product the months now become the cycles that start within them, rounded up (3 months on a yearly variant are 1 cycle, 13 are 2). When the variants need different counts, the discount keeps the largest group and the plan names the variants it leaves out (`discount_products_narrowed`), and a discount whose variants are all billed in weeks or days is skipped (`duration_unsupported`); one-time variants keep it. A 100% discount forever, which Creem refuses, becomes repeating for 1,200 billing cycles, as in the other migrators. On a stored discount, the migrated variants whose cycles don't give the count leave it in an update of their own before any product is written; a product you added stays (one without a key, or with a key of your own), with a warning (`discount_product_kept`). A discount an earlier version stored with the months as its count is updated on the next run. Once it has been redeemed its count can't change: it keeps the stored count on the variants that count fits and the others leave it (`discount_count_kept`), and when none fits, its update fails (`discount_redeemed`) and no variant leaves it. When a new subscription variant, or one whose billing period changes, isn't written, the discount isn't written either (`dependency_failed`); a new one-time variant that isn't written is left out of it (`product_not_written`), unless none of its variants was written, and a variant whose billing period changes leaves every repeating discount stored in Creem first, as in `creem migrate polar`.
- Updated dependencies [55674ee]
  - creem@2.2.0

## 0.12.0

### Minor Changes

- 478df02: `creem catalog promote` copies the store's test catalog (meters and products) into live, pairing items by key (`external_id`), and `creem catalog link` and `creem catalog unlink` pair and unpair a test and a live item by hand.
  - `catalog promote` runs Creem's dry run first and follows `next_cursor` until the run is complete. In a terminal it asks for each `needs_key` item's key (a numbered list of live items with the same name, and the proposed key), for each feature that needs a key, and for each `possible_rename` (create, or re-pair with a live item), offers to copy live-only `metadata` keys into test, runs the dry run again after any of these writes, and asks before the real run. A write that may have gone through (a timeout, a `5xx`, a half-done pair) is named, and its item is asked about again after a fresh dry run; a `401` or `403` stops the command with exit 3. `--dry-run` previews only; `--yes` confirms the real run but never a key, and stops before it on a `possible_rename` unless `--create <test id>` names the item; `--force` writes the other items when the check refuses one; `--select meters=…|products=…` takes `all` or test ids. Every item's result, error code and message is printed with the `run_id`; `--json` prints `{ preview, run }`. The exit code is 4 when an item ends `failed`, `conflict`, `blocked` or `needs_key`, or `not_written` because it changed since the check. Promote waits 90 s per page unless `--timeout` is given; a run whose later page fails prints what it got, with its `run_id`, and exits 4 (3 for a `401` or `403`, with a `429`'s `Retry-After`).
  - `catalog link --kind product|meter|feature` checks the key on both sides with a dry run, then writes live first and test second, and reports "Live written" when the test write fails; running it again finishes the pair. Without `--key` it proposes a key and asks; outside a terminal `--key` is required. A feature's key is written through each side's product, re-sending the product's other features of that type. `catalog unlink` clears the live item's key after confirmation.
  - These commands use the store's live and test keys: `CREEM_LIVE_API_KEY` and `CREEM_TEST_API_KEY`, else the current key when it belongs to that environment. In a terminal a missing key is asked for and never saved, and must be that environment's key; otherwise the command exits 3 and names the variable.

- 7fe9f96: The CLI follows the regenerated SDK:
  - New commands: `product-groups create` (an upsert when `--external-id` is set), `product-groups update <id>`, `product-groups delete <id>`, `product-groups add-product <id>`, `product-groups remove-product <id> --product-id <id>` and `catalog validate --data <batch>`, which checks up to 100 meter and product writes together without writing anything.
  - `products`, `discounts` and `meters` `create` and `update`, and `product-groups create` and `update`, take `--dry-run`, a switch: the API runs the write and rolls it back, and the answer's `writeResult.dryRun` is `true`. The creates take `--if-none-match '*'` to create only.
  - `products create` no longer refuses a missing `--name`, `--description`, `--price`, `--currency` or `--billing-type` itself, because with `--external-id` it can update an existing product with only the fields sent; the API still answers `400` for a create without them.
  - `subscriptions list` takes `--product-id`, `--price-id` and `--customer-id`, filtered by the API. `--status` still takes one status and reads every page; a status the API knows is now also sent as its filter, so fewer pages come back.

- 50c5d5f: `creem migrate lemon-squeezy` can now run again safely. It keys every product by `ls_variant_<id>` and every discount by `ls_discount_<id>` in `external_id`, reads your Creem store first, and prints a plan of what it creates, updates, leaves unchanged and skips before the first write. A second run finds what the first one wrote and writes nothing when nothing changed.
  - New mappings: free one-time products, pay-what-you-want one-time products with their suggested price, custom billing cycles (weekly and others), trials in days, the LS tax code, license key settings as a license key feature, and files as file downloads, uploaded through `POST /v1/files` and uploaded again only when their SHA-256 changed. Discount codes limited to some variants now apply to those products instead of being skipped; other codes apply to every migrated product, including products from earlier runs. A code with a redemption limit gets what's left of it, read from Lemon Squeezy's redemption count, and a used-up code is skipped.
  - Skipped with the reason in the plan: free subscriptions, usage-based and tiered prices, unsupported billing cycles, pay what you want with a minimum below 1.00, draft variants, discount codes longer than 14 characters, files that couldn't be downloaded, and the hidden default variant of a product with other variants. Discount names longer than 40 characters are shortened with a warning. Product groups are listed for you to create in the dashboard. Keyed Creem products whose variant is gone or no longer migrated, and active keyed Creem discounts whose code is gone or no longer migrated, are listed with an `orphaned` warning and left as they are.
  - A re-run keeps what you added in Creem: your own files in a migrated file feature, your own products and metadata, and your own features. A migrated discount's products only grow: a product Lemon Squeezy no longer lists stays, with a `discount_product_kept` warning, because the CLI can't tell it from one you added. A file of yours is never taken as the Lemon Squeezy file, even with the same name and size, because the API can't show its contents; the Lemon Squeezy file is uploaded next to it.
  - `--json` prints a versioned migration report (`schema: "creem.migration_report"`, `version: 1`). With `--yes` it runs the plan and prints the result. Exit code `2` means invalid options, an `--adopt` answer that can't be applied, or a missing API key; `4` means the Lemon Squeezy store couldn't be read completely and nothing was written; `6` means the run finished with failed items; `7` means an adoption proposal is unanswered and nothing was written (also for `--dry-run` and a `--json` plan).
  - Adoption: a Creem product without a key and the same name (ignoring case and spacing), or a discount with the same code, is proposed with every candidate and its differences, never preselected. In a terminal, the CLI asks about each candidate. Without one, `--adopt <key>=<creem id>` adopts that object (also an unkeyed one whose name differs), `--adopt <key>=new` creates a new one, and `--adopt` alone adopts every proposal with one candidate. Answers are checked before anything is asked or written: one for a key the plan doesn't have, an unknown or keyed object, or an object another answer already adopts stops the command. `--yes` never answers a proposal. An adopted product's own keyless license-key feature, or file feature holding a file of the same name, gets the key instead of a second feature being added; the Lemon Squeezy file is added next to the merchant's files.
  - The command no longer fetches Lemon Squeezy customers, and no longer says customers are migrated.

- 7fe9f96: `creem migrate lemon-squeezy` writes through Creem's keyed upserts and has Creem check every write before the first one:
  - Products, product groups and discounts are written with `POST` and their key in `external_id` (`ls_variant_<id>`, `ls_product_<id>`, `ls_discount_<id>`), which creates the object when the key is new and changes only the fields sent otherwise. Two runs at the same time can't create an object twice. Only two writes still go by ID: adopting an object without a key, which makes the item's changes in the same request, and an update that clears a trial, a redemption limit or an expiry date, which the upsert can't send.
  - Product groups are created now: one per Lemon Squeezy product with two or more subscription variants, with the variants first, in Lemon Squeezy's order. The CLI never removes a product from a group: any other product stays after the variants, and one with a variant key that Lemon Squeezy doesn't list for that product carries a `group_product_kept` warning; when that product is a variant of another Lemon Squeezy product that gets its own group, the warning also says Creem refuses that group until you move it (a product is in one group only). If you already made the group in the dashboard, Creem refuses the new one and the plan names the command that gives yours the key.
  - Before the first write, Creem checks the plan without writing anything: the products together with `POST /v1/catalog/validate`, and each product group and discount with `?dry_run=true`. The plan shows what Creem would do with each item. When Creem refuses an item, nothing is written, the item carries Creem's error and a hint, and the command exits with the new code `8`, also for `--dry-run` and a `--json` plan. `--force` writes the other items and leaves the refused ones out (exit `6`).
  - Only Creem refusing an item counts as a refusal. When Creem is unavailable, times out or refuses the API key during the check, nothing is written and the command exits `1` (`3` for the key). A rate limit is waited out as long as `Retry-After` says, up to a minute, and the request sent again; a longer wait stops the command there, with what it already wrote, the wait named and exit `1`.
  - During the run, each write runs as a dry run again right before it. When Creem answers a dry run without `write_result.dry_run: true`, the command stops, prints what it wrote before, and exits `1`.
  - `--dry-run` is this check alone: it writes and uploads nothing.
  - A store migrated by the previous version re-runs with every item unchanged; the only new writes are its product groups.

### Patch Changes

- Updated dependencies [478df02]
- Updated dependencies [7fe9f96]
- Updated dependencies [7fe9f96]
  - creem@2.1.0

## 0.11.0

### Minor Changes

- 2020a54: `creem` 2.0 follows the current API:
  - New methods: `productGroups.list({ limit, startingAfter, endingBefore, externalId })` and `productGroups.get({ id })` read product groups, `products.listPrices({ id })` lists a product's price versions, `discounts.update({ id, updateDiscountRequestEntity })` changes a discount, and `files.createUpload(request)` and `files.confirmUpload({ id })` upload a file a product's `file` feature can deliver.
  - `discounts.create` and `meters.createMeter` take an optional `idempotencyKey`, sent as the `Idempotency-Key` header. A create with a key that is still in progress, or failed with an unclear outcome less than 5 minutes ago, answers `429`: `discounts.create` throws `TooManyRequestsErrorEntity`, and `meters.createMeter` throws `UsageMeteringErrorApiResponseDto`. Neither `TooManyRequestsErrorEntity` nor `UsageMeteringErrorApiResponseDto` is an `APIError`, so a 1.x `catch` that checks `instanceof APIError` for a 429 from either method no longer matches; catch `CreemError` and read `statusCode` to handle a 429 from any method. Because both methods gained a parameter, their body moves under its name: `discounts.create({ createDiscountRequestEntity, idempotencyKey })` and `meters.createMeter({ createMeterApiRequestDto, idempotencyKey })`. The migration guide lists them.
  - Discounts can name their products by `external_id` (`appliesToProductExternalIds`) and carry their own `externalId`; `appliesToProducts` is no longer required when the other list names a product. Features carry an `externalId`, and products return `abandonedCartRecoveryEnabled`, which `products.update` also takes, along with `customFields`.
  - Products take `licenseKey`, `custom` (private note) and `file` features on create and update; an update entry with `deleted: true` removes one feature (typed as `{ id, deleted: true }`; an untyped entry with more fields is still sent as a deletion), and `status` archives or unarchives. `products.update` returns a `ProductWriteResponseEntity`, the product plus `writeResult.warnings`. Customers take `country`, and `name` is optional on create; checkouts take and return `trialPeriodDays`; meters return `locked`.
  - A feature entry's `type` is its string literal, such as `"customerCredits"`; the 1.x enum `ProductFeatureRequestType` is removed.
  - In the `marketplace.grant.requested` webhook, `deadlineAt`, `order.transactionId` and `order.paidAt` are `string | null`. The empty `DeadlineAt`, `TransactionId` and `PaidAt` types they had in 1.x are removed; 1.x failed to parse an event with a value in one of them.
  - The `credits.reversed` webhook event: `parseWebhookEventEntity` and `constructWebhookEventEntity` parse it into its own shape, with a `CustomerCreditsReversalEntity` as `object`.

  The CLI's `discounts create` and `meters create` take `--idempotency-key`, and `discounts create` accepts a discount whose products are named only in `appliesToProductExternalIds`. New read-only commands: `product-groups list` (cursor pagination with `--limit`, `--starting-after`, `--ending-before` and `--all`, filtered by `--external-id`), `product-groups get <id>` and `products prices <id>`, which lists a product's price versions. `discounts update <id>` changes a discount (body flags as on `discounts create`, or `--data`), and `files create-upload` and `files confirm-upload <id>` create and confirm a file upload. `customers create` no longer requires `--name`. `discounts create` and `discounts update` take a fractional `--percentage`, such as `12.5`, as the API does; the CLI refused one before.

### Patch Changes

- 2020a54: Every SDK method now takes one request object, then the optional `RequestOptions`: `creem.products.update({ id, updateProductRequestEntity }, options)` instead of `creem.products.update(id, body, options)`. The HTTP API doesn't change. Why: with positional arguments, a new optional API parameter was inserted before `options`, so existing calls stopped compiling (and in JavaScript sent the options object as that parameter). With a request object, a new parameter of an operation that already has one is a new optional property and no call changes, so upcoming parameters such as `dry_run`, `If-None-Match` and `If-Match` on those operations arrive in minor releases. The 17 methods that take only a body keep taking it; the migration guide says what changes if one of them gains a parameter.
  - A method whose parameters are all optional still takes the object: `creem.products.search()` becomes `creem.products.search({})`.
  - The bundled MCP server's tools take the same request object (`{ "request": { … } }`).
  - The CLI moves to the new signatures; its existing commands and flags don't change. `subscriptions list --status` accepts any status, and a billing type the CLI doesn't know is shown as it is instead of as recurring.
  - Response enums are open: a value the API adds later comes through as a string instead of failing the response. The same holds for webhook payloads parsed with `parseWebhookEventEntity` / `constructWebhookEventEntity`, and an unknown event type comes back as the unknown variant (`eventType: "UNKNOWN"`, the payload in `raw`) instead of throwing. A known event type whose payload doesn't match its schema, or a payload without an `eventType`, still throws. So new values and new webhook event types are minor releases from now on. A `switch` over the known values is no longer exhaustive: a `never` exhaustiveness check no longer compiles, and neither does a function that returns from every case when its return type is declared or `noImplicitReturns` is on (with an inferred return type it compiles and its return type gains `undefined`). Add a `default` branch.
  - `@creem_io/convex` calls the new signatures and now needs `creem` 2 as its peer dependency (`^2.0.0`); its component API doesn't change, except that a credit entry's `side` is typed as a string, because the SDK now passes a side the API adds later through. The webhook route acknowledges an event type it doesn't know with `202` instead of answering `400`, so Creem stops retrying it. A malformed payload of a known event type, or one without an `eventType`, still gets `400`, and the route and the `parseSubscription` / `parseCheckout` / `parseProduct` / `parseRefund` helpers log only what failed, not the payload. `parseGeneratedWebhookEvent` now parses with the SDK's `parseWebhookEventEntity`, so it follows the same rules.

  `packages/sdk/MIGRATION.md` lists every changed method next to its new form.

- Updated dependencies [2020a54]
- Updated dependencies [2020a54]
  - creem@2.0.0

## 0.10.0

### Minor Changes

- d7a4947: Support the refreshed API: `transactions list` takes `--status`, `--created-after` and `--created-before`, `products list` and `meters list` take `--external-id`, and `customer-credits debit` and `customer-credits transactions create` take `--moderation-id`. Product and meter create/update accept `--external-id`, and products accept `--metadata`.

### Patch Changes

- Updated dependencies [d7a4947]
  - creem@1.14.0

## 0.9.0

### Minor Changes

- 690edab: Add `creem listen`: receive your store's webhooks on your machine without a tunnel or a deploy. The command creates a temporary `cli` delivery-mode endpoint, forwards each event to a local URL with the real body and `creem-signature` header, reports the local result back to Creem, and deletes the endpoint on exit. New SDK methods `webhooks.listPendingEvents` and `webhooks.acknowledgeEvent`, plus `delivery_mode` on webhook create/read, back it (`creem webhooks pending` / `creem webhooks ack` expose them directly).

  Validate pending-feed limits as integers from 1 to 100, report the stored first acknowledgment outcome, and drain all pending pages with `--once`.

### Patch Changes

- Updated dependencies [690edab]
  - creem@1.13.0

## 0.8.0

### Minor Changes

- b9d214c: Products API: metered pricing and credit grants from code.
  - `products.create` / `products.update` accept `usagePrices[]` (meter, tax-exclusive unit price in minor units per meter unit, free allowance, cap, settlement mode, target credit bucket, trial usage mode) and `features[]` of type `customerCredits` (a credit grant into a customer credit bucket). On update the arrays are the product's complete set: omit to leave untouched, `[]` to remove, include `id` to edit in place.
  - Product responses (`get`, `search`, list) expose `usagePrices[]` and each credit feature's `customerCredits`.
  - Regenerated from the current OpenAPI document, which also brings the product `trialPeriodDays` / `trialPrice` / `businessNetPricing` fields and `customers.update` `email` into the SDK types and the MCP tool schemas.
  - CLI: `products create` and `products update` carry the new fields through `--data`; the parity gate covers them.

### Patch Changes

- Updated dependencies [b9d214c]
  - creem@1.12.0

## 0.7.0

### Minor Changes

- 5ba19e4: Expose the webhook endpoint management surface. The SDK gains `webhooks.list`, `webhooks.create`, `webhooks.get`, `webhooks.update`, `webhooks.delete` and `webhooks.getSecret`, the bundled MCP server gains the matching `webhooks-*` tools, and the CLI gains `creem webhooks …` commands (list, create, get, update, delete, secret). Deleting a webhook is a destructive operation and prompts for confirmation or requires `--yes`.

### Patch Changes

- Updated dependencies [5ba19e4]
  - creem@1.11.0

## 0.6.1

### Patch Changes

- f862ca9: Fix seven OpenAPI field types that made the generated SDK reject valid responses or strip a request body: customers with an `external_id` no longer fail `customers get/list/create/update` or `checkouts get`; usage event `properties` are sent intact instead of `{}`; `events preview` and its error reports parse; `checkouts get` works for license-key products.
- Updated dependencies [f862ca9]
  - creem@1.10.1

## 0.6.0

### Minor Changes

- 54e329a: Expose the Customer Credits transactions surface. The SDK gains `customerCredits.postTransaction` (balanced multi-entry transactions across accounts), `customerCredits.getTransaction`, `customerCredits.reverseTransactionById`, and `customerCredits.listTransactionsByReference`, with matching `creem customer-credits transactions …` CLI commands (create, get, reverse, list). Posting and reversing transactions are destructive operations and prompt for confirmation or require `--yes`.

### Patch Changes

- Updated dependencies [54e329a]
  - creem@1.10.0

## 0.5.0

### Minor Changes

- db88e5d: Usage events: customer resolution and a single attribute bag.
  - Ingest and preview events now take **exactly one** of `customerId` (the
    Creem customer id, validated to exist) or the new `externalCustomerId`
    (your own id for the customer, resolved via the customer's registered
    `external_id`). Unknown references reject the whole batch with a 422
    naming the offending event.
  - Customers gain `external_id` on create, update, and the customer entity
    (unique per store; send `null` on update to clear it). CLI:
    `creem customers create|update --external-id`.
  - Preview reports now include the resolved `customer_id` per event.
  - **Contract cut on the pre-release usage surface**: the `metadata` field is
    removed from usage events — the server now rejects it with a 422. Put
    event attributes in `properties`, the bag meters aggregate and filter on.
    This surface shipped days ago with zero production adoption, hence the
    minor bump.

### Patch Changes

- Updated dependencies [db88e5d]
  - creem@1.9.0

## 0.4.0

### Minor Changes

- 0e6e264: Add the usage-based billing surface: new `events` group (`ingestEvents` batch usage ingestion, `previewEvents` dry-run, `listEvents` with computed `matched_meters`) and `meters` group (create, list, get, update, preview, preview-stored, per-customer consumed units, archive, unarchive) in the SDK, with matching `creem events …` (ingest, preview, list) and `creem meters …` CLI commands. Ingest responses carry advisory warnings when an event will not aggregate as sent. Customer-credits operations drop their experimental marker.

### Patch Changes

- Updated dependencies [0e6e264]
  - creem@1.8.0

## 0.3.0

### Minor Changes

- dbbc55d: Expand CLI commands and request inputs for product/customer/subscription updates, refunds, licenses, stats, moderation, customer credits, affiliate invitations, and revenue splits. Compile against the workspace SDK and enforce operation, input, command, and documentation parity in CI.

  Add environment-key authentication, complete camelCase JSON/file/stdin request bodies, typed validation, page/cursor traversal, streaming NDJSON, global output options, structured trace-aware errors, and non-retrying writes. Preserve large credit amounts as strings.

  Compatibility changes: subscription and discount lists now use the authoritative SDK search endpoints; subscription list JSON removes the old transaction-derived `note` field. Destructive commands (including updates and upgrades) require a TEST/LIVE confirmation interactively or `--yes` in automation and JSON/NDJSON modes. Existing command paths and aliases remain available.

  Preserve the legacy `creem help [command]` path, list pagination defaults, immediate cancellation mode, and fixed-discount USD default. Allow migration previews without target credentials and scope-restricted API keys when login validation authenticates successfully but the validation probe is forbidden.

  Restore Homebrew, npm, and npx installation choices in the docs. Keep the README focused on getting started and link to the canonical guides and command reference.

### Patch Changes

- Updated dependencies [b0276f9]
  - creem@1.7.0

## 0.2.3

### Patch Changes

- 3cf0b89: Include consistent MIT licensing, repository metadata, release documentation,
  and explicit workspace dependency references in published package artifacts,
  and make dual CommonJS/ESM type entrypoints resolve to their matching declaration
  format.

> Renamed from `creem-cli` to `@creem_io/cli` to follow the `@creem_io` scope convention. The installed command remains `creem`.

## 0.2.1

### Patch Changes

- 6725550: add multi-store support to Lemon Squeezy migration

## 0.2.0

### Minor Changes

- daf1f59: Add `creem-cli` as a new package in the monorepo — the official command-line tool for managing Creem products, customers, subscriptions, checkouts, transactions, and discounts from the terminal. Also supports migrating from LemonSqueezy via `creem migrate`.
