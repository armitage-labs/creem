import { defineCatalog, type Catalog } from "../../src/catalog";

// Compiled by tests/catalog-module.test.ts: every `@ts-expect-error` below must
// be needed, so the types flag these mistakes in an editor.

export const valid: Catalog = defineCatalog({
  version: 1,
  meters: [{ external_id: "api-calls", name: "API calls", event_name: "api.call" }],
  products: [
    {
      external_id: "pro-monthly",
      name: "Pro",
      price: 2900,
      currency: "USD",
      billing_type: "recurring",
      billing_period: "every-month",
      usage_prices: [
        { meter_external_id: "api-calls", unit_price: 0.002, settlement_mode: "postpaid" },
      ],
    },
  ],
  product_groups: [{ external_id: "plans", name: "Plans", products: [{ external_id: "pro" }] }],
  discounts: [{ external_id: "launch", name: "Launch", type: "percentage", percentage: 20 }],
});

defineCatalog({
  version: 1,
  // @ts-expect-error a misspelt field
  products: [{ external_id: "pro", name: "Pro", pirce: 2900 }],
});

defineCatalog({
  version: 1,
  // @ts-expect-error an entry needs its key
  products: [{ name: "Pro", price: 2900 }],
});

defineCatalog({
  version: 1,
  // @ts-expect-error the REST field name is snake_case
  products: [{ external_id: "pro", name: "Pro", billingType: "recurring" }],
});

// @ts-expect-error only version 1 exists
defineCatalog({ version: 2 });
