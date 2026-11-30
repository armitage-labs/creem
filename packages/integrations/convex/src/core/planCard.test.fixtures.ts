/**
 * Plans and products for the plan card tests in core, React and Svelte.
 */
import type { ConnectedProduct } from "./model.js";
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
