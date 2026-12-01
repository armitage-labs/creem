---
"creem": minor
---

Regenerate the SDK from the live Creem API contract.

- `catalog.getRevision()` reads the store's catalog revision, an opaque value that changes after any write to its products, meters, discounts or product groups.
- Product and meter writes take `ifMatch` (`If-Match`). With a stale tag the write answers `412` and changes nothing.
- `products.create`, `get`, `update` and `archive`, and `meters.createMeter`, `getMeter`, `updateMeter`, `archiveMeter` and `unarchiveMeter` now return `{ headers, result }`. `headers.etag` is the `ETag` to send back in `ifMatch`, and `result` is the entity these methods returned before. Read the entity from `result`:

  ```ts
  const { result: product, headers } = await creem.products.get({ id });
  await creem.products.update({
    id,
    ifMatch: headers.etag?.[0],
    updateProductRequestEntity: { name: "Pro" },
  });
  ```

- Products answer `cancelReasonEmailEnabled`, and product writes accept it. Customer writes accept `suppressTestModeEmails`. `stats.getSummary()` answers `storeId`.
- `catalog.promote()` selects `productGroups` and `discounts` too, and its feature candidates carry the test feature's `externalId`.
