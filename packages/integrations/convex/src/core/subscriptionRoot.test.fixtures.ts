/**
 * Shared data for the React and Svelte `Subscription.Root` render tests: two
 * unit-based plans, the entity subscribed to the first one with 3 units. The
 * other plans render only where a test lists them: app-owned free and trial
 * plans, a yearly-only plan and a monthly trial with a Creem product.
 */
import { ConvexError } from "convex/values";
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
    {
      planId: "pro",
      category: "paid",
      billingType: "recurring",
      creemProductIds: {
        "every-month": "prod_pro_m",
        "every-year": "prod_pro_y",
      },
    },
    { planId: "free", category: "free", billingType: "custom" },
    // App-owned, activated with `plans.activate` rather than a checkout.
    { planId: "no-card-trial", category: "trial", billingType: "custom" },
    {
      planId: "annual",
      category: "paid",
      billingType: "recurring",
      creemProductIds: { "every-year": "prod_annual_y" },
    },
    {
      planId: "trial",
      category: "trial",
      billingType: "recurring",
      creemProductIds: { "every-month": "prod_trial_m" },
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
  customers: {
    portalUrl: "customersPortalUrl",
    billingEmail: "customersBillingEmail",
    updateBillingEmail: "customersUpdateBillingEmail",
  },
  credits: { getBalance: "creditsGetBalance" },
} as unknown as ConnectedBillingApi;

const activeSubscription = (
  id: string,
  productId: string,
  cancelAtPeriodEnd: boolean,
  recurringInterval = "every-month",
) => ({
  id,
  productId,
  status: "active",
  cancelAtPeriodEnd,
  currentPeriodEnd: "2026-12-28T00:00:00.000Z",
  currentPeriodStart: "2026-11-28T00:00:00.000Z",
  units: 3,
  recurringInterval,
});

export const billingModel = ({
  cancelAtPeriodEnd = false,
  subscribed = true,
  subscribedTo = "prod_team_m",
  subscribedInterval = "every-month",
  alsoSubscribedTo,
  scheduledUpdate = false,
  entityId = "user_1",
}: {
  cancelAtPeriodEnd?: boolean;
  /** Without a subscription, a saved checkout intent resumes. */
  subscribed?: boolean;
  /** The product of the subscription, `team` monthly unless named. */
  subscribedTo?: string;
  /** The subscription's billing interval. */
  subscribedInterval?: string;
  /** A second active subscription, to this product. */
  alsoSubscribedTo?: string;
  /** A pending period-end switch of the first subscription, to `business`. */
  scheduledUpdate?: boolean;
  /** The entity the model is for: the caller's default one unless named. */
  entityId?: string;
} = {}): ConnectedBillingModel => ({
  user: { id: "user_1", email: "a@b.com" },
  catalog: billingCatalog,
  // The scheduled-change banner (resume) renders only with a snapshot.
  snapshot: {
    entityId,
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
    product("prod_annual_y", "Annual", 9000),
    product("prod_pro_m", "Pro", 3000),
    product("prod_pro_y", "Pro yearly", 30000),
    product("prod_trial_m", "Trial", 500),
  ],
  ownedProductIds: [],
  subscriptionProductId: subscribed ? subscribedTo : null,
  appPlanActivations: [],
  appPlanAssignments: [],
  activeSubscriptions: [
    ...(subscribed
      ? [
          activeSubscription(
            "sub_1",
            subscribedTo,
            cancelAtPeriodEnd,
            subscribedInterval,
          ),
        ]
      : []),
    ...(alsoSubscribedTo
      ? [activeSubscription("sub_2", alsoSubscribedTo, false)]
      : []),
  ],
  scheduledSubscriptionUpdates: scheduledUpdate
    ? [
        {
          entityId: "user_1",
          subscriptionId: "sub_1",
          targetProductId: "prod_business_m",
          effectiveAt: "2026-12-28T00:00:00.000Z",
          status: "pending",
          createdAt: "2026-11-28T00:00:00.000Z",
          updatedAt: "2026-11-28T00:00:00.000Z",
        },
      ]
    : [],
  hasCreemCustomer: true,
});

/**
 * A full default section: a paid plan with a Creem trial, a unit-based plan,
 * an enterprise plan, and a trial-category plan the section shows in its own
 * grid below the others.
 */
export const sectionCatalog = defineBillingCatalog({
  version: "section",
  plans: [
    {
      planId: "pro",
      category: "paid",
      billingType: "recurring",
      trialDays: 14,
      recommended: true,
      creemProductIds: {
        "every-month": "prod_pro_m",
        "every-year": "prod_pro_y",
      },
    },
    {
      planId: "business",
      category: "paid",
      billingType: "recurring",
      pricingModel: "unit",
      creemProductIds: { "every-month": "prod_business_m" },
    },
    {
      planId: "enterprise",
      category: "enterprise",
      billingType: "custom",
      title: "Enterprise",
      contactUrl: "https://example.com/sales",
    },
    {
      planId: "trial",
      category: "trial",
      billingType: "recurring",
      creemProductIds: { "every-month": "prod_trial_m" },
    },
  ],
} as const);

export const sectionPlans = ["pro", "business", "enterprise", "trial"];

/**
 * Markup without what differs between two renders of the same layout: the
 * generated ids, and whitespace between tags, which a grid or flex box ignores.
 */
export const withoutIds = (html: string) =>
  html
    .replace(
      /\s(id|for|name|data-ownedby|aria-labelledby|aria-controls)="[^"]*"/g,
      "",
    )
    .replace(/>\s+</g, "><")
    .trim();

/** Failed app-plan activations and the message the root shows for each. */
export const refusedActivations = () => [
  {
    name: "a code without a label shows the server's message",
    error: new ConvexError({
      code: "trial_already_used",
      message: "This trial was already used",
    }),
    labels: undefined,
    shown: "This trial was already used",
  },
  {
    name: "a code with a label shows the label",
    error: new ConvexError({
      code: "trial_already_used",
      message: "This trial was already used",
    }),
    labels: {
      subscription: {
        errors: { trial_already_used: "Diese Testphase wurde schon genutzt" },
      },
    },
    shown: "Diese Testphase wurde schon genutzt",
  },
  {
    name: "entity-changed shows its label",
    error: new ConvexError({ code: "entity-changed", message: "server text" }),
    labels: {
      subscription: { entityChanged: "Die Organisation hat gewechselt" },
    },
    shown: "Die Organisation hat gewechselt",
  },
  {
    name: "entity-changed shows its English default label",
    error: new ConvexError({ code: "entity-changed", message: "server text" }),
    labels: undefined,
    shown: "The billing entity changed, so nothing was sent",
  },
  {
    name: "a failure that isn't a ConvexError shows activateFailed",
    error: new Error("network down"),
    labels: undefined,
    shown: "Activation failed",
  },
];
