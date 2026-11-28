/**
 * Shared data for the React and Svelte `Subscription.Root` render tests: two
 * unit-based plans, the entity subscribed to the first one with 3 units.
 */
import { defineBillingCatalog } from "./catalog.js";
import type { ConnectedBillingApi } from "./connectedApi.js";
import type { ConnectedBillingModel, ConnectedProduct } from "./model.js";

export const billingCatalog = defineBillingCatalog({
  version: "test",
  plans: [
    {
      planId: "team",
      category: "paid",
      billingType: "recurring",
      pricingModel: "unit",
      creemProductIds: { "every-month": "prod_team_m" },
    },
    {
      planId: "business",
      category: "paid",
      billingType: "recurring",
      pricingModel: "unit",
      creemProductIds: { "every-month": "prod_business_m" },
    },
  ],
} as const);

const product = (id: string, name: string, price: number): ConnectedProduct =>
  ({
    id,
    name,
    description: null,
    price,
    currency: "USD",
    billingType: "recurring",
    billingPeriod: "every-month",
    status: "active",
    createdAt: "2026-01-01T00:00:00.000Z",
    modifiedAt: null,
  }) as ConnectedProduct;

/** Function references as strings, which the mocked Convex hooks receive. */
export const billingApi = {
  uiModel: "uiModel",
  checkouts: { create: "checkoutsCreate" },
  subscriptions: {
    update: "subscriptionsUpdate",
    cancel: "subscriptionsCancel",
    resume: "subscriptionsResume",
    cancelScheduledUpdate: "subscriptionsCancelScheduledUpdate",
  },
  plans: { activate: "plansActivate" },
} as unknown as ConnectedBillingApi;

export const billingModel = ({
  cancelAtPeriodEnd = false,
  subscribed = true,
}: {
  cancelAtPeriodEnd?: boolean;
  /** Without a subscription, a saved checkout intent resumes. */
  subscribed?: boolean;
} = {}): ConnectedBillingModel => ({
  user: { id: "user_1", email: "a@b.com" },
  catalog: billingCatalog,
  // The scheduled-change banner (resume) renders only with a snapshot.
  snapshot: {
    entityId: "org_2",
    subscriptions: [],
    orders: [],
    appPlanAssignments: [],
    access: [],
    paymentRecoveryState: "none",
    availableBillingActions: [],
    resolvedAt: "2026-11-28T00:00:00.000Z",
  } as unknown as ConnectedBillingModel["snapshot"],
  allProducts: [
    product("prod_team_m", "Team", 1000),
    product("prod_business_m", "Business", 2000),
  ],
  ownedProductIds: [],
  subscriptionProductId: subscribed ? "prod_team_m" : null,
  appPlanActivations: [],
  appPlanAssignments: [],
  activeSubscriptions: !subscribed
    ? []
    : [
        {
          id: "sub_1",
          productId: "prod_team_m",
          status: "active",
          cancelAtPeriodEnd,
          currentPeriodEnd: "2026-12-28T00:00:00.000Z",
          currentPeriodStart: "2026-11-28T00:00:00.000Z",
          units: 3,
          recurringInterval: "every-month",
        },
      ],
  scheduledSubscriptionUpdates: [],
  hasCreemCustomer: true,
});
