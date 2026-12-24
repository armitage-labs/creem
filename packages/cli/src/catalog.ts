import type * as components from "creem/models/components";

/**
 * ENG-4670: the types of a catalog file written in TypeScript
 * (`creem.catalog.ts`). An entry is the request body of its kind's keyed
 * upsert in the REST field names, with `external_id` required: the same
 * object `creem.catalog.json` holds.
 */

/** An entry is matched to the store's item by its key. */
type Keyed<Body> = Body & { external_id: string };

export type CatalogMeter = Keyed<components.CreateMeterApiRequestDto$Outbound>;
export type CatalogProduct = Keyed<components.CreateProductRequestEntity$Outbound>;
export type CatalogProductGroup = Keyed<components.CreateProductGroupRequestEntity$Outbound>;
export type CatalogDiscount = Keyed<components.CreateDiscountRequestEntity$Outbound>;

/** A kind you leave out is not checked and not written. */
export interface Catalog {
  version: 1;
  meters?: CatalogMeter[];
  products?: CatalogProduct[];
  product_groups?: CatalogProductGroup[];
  discounts?: CatalogDiscount[];
}

/**
 * Returns the catalog as it is. It exists for the types: your editor
 * completes the fields and marks one the API does not have.
 *
 * ```ts
 * import { defineCatalog } from "@creem_io/cli/catalog";
 *
 * export default defineCatalog({
 *   version: 1,
 *   products: [{ external_id: "pro-monthly", name: "Pro", price: 2900, currency: "USD" }],
 * });
 * ```
 */
export function defineCatalog(catalog: Catalog): Catalog {
  return catalog;
}
