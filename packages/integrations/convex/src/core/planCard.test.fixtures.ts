/**
 * Plans and products for the plan card tests in core, React and Svelte.
 */
import { defaultBillingLabels, type BillingLabels } from "./i18n.js";
import type { ConnectedProduct } from "./model.js";
import type { PlanCardPartClasses } from "./planCardClasses.js";
import type { UIPlanEntry } from "./types.js";

const product = (id: string, price: number): ConnectedProduct =>
  ({
    id,
    name: id,
    description: null,
    price,
    currency: "USD",
    billingType: "recurring",
    billingPeriod: "every-month",
    status: "active",
    createdAt: "2026-01-01T00:00:00.000Z",
    modifiedAt: null,
  }) as ConnectedProduct;

export const cardProducts = [
  product("prod_pro_m", 3000),
  product("prod_seats_m", 1000),
];

/** A recommended monthly plan with a 14-day trial and a Markdown description. */
export const proPlan: UIPlanEntry = {
  planId: "pro",
  category: "paid",
  billingType: "recurring",
  creemProductIds: { "every-month": "prod_pro_m" },
  title: "Pro",
  description: "Everything in **Basic**, plus:\n\n- Priority support",
  recommended: true,
  trialDays: 14,
};

/** A unit-based plan, billed per seat. */
export const seatsPlan: UIPlanEntry = {
  planId: "seats",
  category: "paid",
  billingType: "recurring",
  pricingModel: "unit",
  creemProductIds: { "every-month": "prod_seats_m" },
  title: "Seats",
};

/** An app-owned free plan. */
export const freePlan: UIPlanEntry = {
  planId: "free",
  category: "free",
  billingType: "custom",
  title: "Free",
};

/** An enterprise plan with a contact URL. */
export const enterprisePlan: UIPlanEntry = {
  planId: "enterprise",
  category: "enterprise",
  billingType: "custom",
  title: "Enterprise",
  contactUrl: "https://example.com/sales",
};

/** Labels whose monthly interval carries trailing text, so a price has a tail. */
export const labelsWithTail: BillingLabels = {
  ...defaultBillingLabels,
  priceInterval: {
    ...defaultBillingLabels.priceInterval,
    "every-month": "/mo excl. VAT",
  },
};

/** The root class each part test sets, keyed by the test's part name. */
export const rootClassesFor: Record<string, PlanCardPartClasses> = {
  frame: { card: "root-part" },
  ItemHeader: { header: "root-part" },
  ItemTitle: { title: "root-part" },
  ItemBadge: { badge: "root-part" },
  ItemPrice: { price: { root: "root-part" } },
  "ItemPrice amount": { price: { main: "root-part" } },
  "ItemPrice interval": { price: { suffix: "root-part" } },
  "ItemPrice tail": { price: { tail: "root-part" } },
  ItemPriceCaption: { priceCaption: "root-part" },
  ItemActions: { actions: "root-part" },
  ItemUnitPicker: { unitPicker: { root: "root-part" } },
  "ItemUnitPicker row": { unitPicker: { row: "root-part" } },
  "ItemUnitPicker label": { unitPicker: { label: "root-part" } },
  "ItemUnitPicker stepper": { unitPicker: { numberInput: "root-part" } },
  "ItemUnitPicker change": { unitPicker: { secondary: "root-part" } },
  ItemCTA: { cta: "root-part" },
  ItemCancel: { cancel: "root-part" },
  ItemTrialCaption: { trialCaption: "root-part" },
  ItemDescription: { description: "root-part" },
};
