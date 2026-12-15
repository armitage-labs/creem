import { v, type Infer, type ObjectType } from "convex/values";
import schema from "../component/schema.js";

/**
 * Convex validators for every value the connected widgets read.
 *
 * These are the single source of truth: the matching TypeScript types in
 * `types.ts` and `model.ts` are derived from them with `Infer<>`, and the
 * generated `creem.api({ resolve })` functions use them as `returns`
 * validators. That gives Convex clients real end-to-end types instead of
 * `any`, and makes a shape drift a build error rather than a runtime surprise.
 *
 * Import this module from server code only — it pulls in `convex/values` at
 * runtime. UI code should import the derived types from `types.js`/`model.js`,
 * which erase at build time.
 */

export const recurringCycleValidator = v.union(
  v.literal("every-month"),
  v.literal("every-three-months"),
  v.literal("every-six-months"),
  v.literal("every-year"),
  v.literal("custom"),
);

export const paymentRecoveryStateValidator = v.union(
  v.literal("none"),
  v.literal("warning"),
  v.literal("blocked"),
);

export const availableActionValidator = v.union(
  v.literal("checkout"),
  v.literal("portal"),
  v.literal("cancel"),
  v.literal("reactivate"),
);

const nullableString = v.union(v.string(), v.null());

// ── Billing snapshot ──────────────────────────────────────────────────

export const billingSnapshotSubscriptionValidator = v.object({
  planId: nullableString,
  productId: v.string(),
  subscriptionId: v.string(),
  status: v.string(),
  recurringCycle: v.union(recurringCycleValidator, v.null()),
  kind: v.optional(v.string()),
  units: v.optional(v.union(v.number(), v.null())),
  cancelAtPeriodEnd: v.optional(v.boolean()),
  currentPeriodEnd: v.optional(nullableString),
  trialEnd: v.optional(nullableString),
  /** Set once the subscription is over, so consumers can ignore history. */
  endedAt: v.optional(nullableString),
});

export const billingSnapshotOrderValidator = v.object({
  planId: nullableString,
  orderId: v.string(),
  productId: v.string(),
  status: v.string(),
});

export const appPlanAssignmentValidator =
  schema.tables.appPlanAssignments.validator;

export const appPlanActivationValidator =
  schema.tables.appPlanActivations.validator;

/**
 * Wire shape of a scheduled update as it crosses the component boundary.
 *
 * Mirrors the component table, except `scheduledFunctionId` is a plain string:
 * the `Id<"_scheduled_functions">` brand belongs to the component's own data
 * model and does not survive the boundary.
 */
export const scheduledSubscriptionUpdateValidator = v.object({
  ...schema.tables.scheduledSubscriptionUpdates.validator.fields,
  scheduledFunctionId: v.optional(v.string()),
});

export const billingAccessItemValidator = v.union(
  v.object({
    source: v.literal("creem_subscription"),
    kind: v.literal("subscription"),
    planId: nullableString,
    productId: v.string(),
    subscriptionId: v.string(),
    status: v.string(),
    recurringCycle: v.union(recurringCycleValidator, v.null()),
    units: v.optional(v.union(v.number(), v.null())),
    currentPeriodEnd: v.optional(nullableString),
    trialEnd: v.optional(nullableString),
  }),
  v.object({
    source: v.literal("creem_order"),
    kind: v.literal("one_time"),
    planId: nullableString,
    productId: v.string(),
    orderId: v.string(),
    status: v.string(),
  }),
  v.object({
    source: v.literal("app_plan_assignment"),
    kind: v.literal("app_plan"),
    planId: v.string(),
    status: v.union(
      v.literal("active"),
      v.literal("scheduled"),
      v.literal("ended"),
    ),
    startsAt: v.string(),
    endsAt: v.optional(nullableString),
    assignmentSource: v.optional(v.string()),
    subscriptionId: v.optional(v.string()),
  }),
);

export const billingSnapshotValidator = v.object({
  entityId: v.string(),
  catalogVersion: v.optional(v.string()),
  subscriptions: v.array(billingSnapshotSubscriptionValidator),
  orders: v.array(billingSnapshotOrderValidator),
  appPlanAssignments: v.array(appPlanAssignmentValidator),
  access: v.array(billingAccessItemValidator),
  paymentRecoveryState: paymentRecoveryStateValidator,
  availableBillingActions: v.array(availableActionValidator),
  resolvedAt: v.string(),
});

// ── Connected billing model ───────────────────────────────────────────

/** Synced Creem product, exactly as stored in the component's `products` table. */
export const connectedProductValidator = schema.tables.products.validator;

export const connectedActiveSubscriptionValidator = v.object({
  id: v.string(),
  productId: v.string(),
  status: v.string(),
  cancelAtPeriodEnd: v.boolean(),
  currentPeriodEnd: nullableString,
  currentPeriodStart: v.string(),
  units: v.union(v.number(), v.null()),
  recurringInterval: nullableString,
  trialEnd: v.optional(nullableString),
});

export const connectedBillingUserValidator = v.object({
  /** Host-app user ID. Generic across integrations — not a Convex document ID. */
  id: v.string(),
  email: v.string(),
});

/**
 * `catalog` is app-authored data round-tripping through the query, so it is
 * intentionally unvalidated.
 *
 * The `PlanCatalog` TypeScript type is the contract; a strict validator here
 * would reject catalogs carrying app-specific metadata.
 */
export const connectedBillingModelValidator = v.object({
  user: v.union(connectedBillingUserValidator, v.null()),
  catalog: v.optional(v.any()),
  snapshot: v.union(billingSnapshotValidator, v.null()),
  allProducts: v.array(connectedProductValidator),
  ownedProductIds: v.array(v.string()),
  subscriptionProductId: nullableString,
  activePlanId: v.optional(nullableString),
  activeFreePlanId: v.optional(nullableString),
  appPlanActivations: v.array(appPlanActivationValidator),
  appPlanAssignments: v.array(appPlanAssignmentValidator),
  activeSubscriptions: v.array(connectedActiveSubscriptionValidator),
  scheduledSubscriptionUpdates: v.array(scheduledSubscriptionUpdateValidator),
  hasCreemCustomer: v.boolean(),
});

// ── Transactions ──────────────────────────────────────────────────────

export const connectedTransactionValidator = v.object({
  id: v.string(),
  amount: v.number(),
  amountPaid: v.optional(v.union(v.number(), v.null())),
  discountAmount: v.optional(v.union(v.number(), v.null())),
  currency: v.string(),
  type: v.string(),
  taxCountry: v.optional(nullableString),
  taxAmount: v.optional(v.union(v.number(), v.null())),
  status: v.string(),
  refundedAmount: v.optional(v.union(v.number(), v.null())),
  order: v.optional(nullableString),
  subscription: v.optional(nullableString),
  customer: v.optional(nullableString),
  description: v.optional(v.string()),
  periodStart: v.optional(v.number()),
  periodEnd: v.optional(v.number()),
  createdAt: v.number(),
});

export const connectedPaginationValidator = v.object({
  totalRecords: v.number(),
  totalPages: v.number(),
  currentPage: v.number(),
  nextPage: v.union(v.number(), v.null()),
  prevPage: v.union(v.number(), v.null()),
});

export const connectedTransactionListValidator = v.object({
  items: v.array(connectedTransactionValidator),
  pagination: connectedPaginationValidator,
});

// ── Customer credits ──────────────────────────────────────────────────

export const creditBalanceValidator = v.object({
  /** Balance as a string to preserve big integer precision. */
  balance: v.string(),
  updatedAt: v.optional(v.string()),
  asOf: v.optional(v.string()),
  /**
   * The entity whose balance this is, from the generated `credits.getBalance`;
   * `Credits.Root` sends it back as `expectedEntityId` on a refresh.
   */
  entityId: v.optional(v.string()),
});

export const creditEntryValidator = v.object({
  id: v.string(),
  transactionId: v.string(),
  accountId: v.string(),
  /** `"debit"` or `"credit"` today; a side the API adds later passes through. */
  side: v.string(),
  amount: v.string(),
  createdAt: v.string(),
});

export const creditEntryListValidator = v.object({
  entries: v.array(creditEntryValidator),
  hasMore: v.boolean(),
});

// ── Customer billing email ────────────────────────────────────────────

/**
 * Result of reading or changing the email address a Creem customer receives
 * invoices and receipts at.
 *
 * `"no-customer"` means the billing entity has no Creem customer yet; Creem
 * creates one on the entity's first checkout. `"shared-customer"` is only
 * returned by updates: other billing entities share the Creem customer (Creem
 * keeps one per store and email address), so its email is not changed.
 */
export const billingEmailResultValidator = v.union(
  v.object({ status: v.literal("ok"), email: v.string() }),
  v.object({ status: v.literal("no-customer") }),
  v.object({ status: v.literal("shared-customer") }),
);

/**
 * Result of the generated billing email actions.
 *
 * Adds `"entity-changed"`: the resolver now picks a different billing entity
 * than the one the caller displayed (for example after an organization switch
 * in another tab). Nothing was read or changed; reload for the new entity.
 */
export const billingEmailActionResultValidator = v.union(
  v.object({ status: v.literal("ok"), email: v.string() }),
  v.object({ status: v.literal("no-customer") }),
  v.object({ status: v.literal("shared-customer") }),
  v.object({ status: v.literal("entity-changed") }),
);

// ── Shared arg validators ─────────────────────────────────────────────
// Use these when writing your own Convex functions that wrap creem methods
// (e.g. for RBAC). They match exactly what the connected widgets send.

/**
 * Convex arg validator for checkout creation.
 *
 * Matches the args sent by `<Subscription.Root>` and `<Product.Root>` widgets.
 * Use in your own `action()` definitions for custom RBAC wrappers.
 */
/**
 * The entity the widget showed when the person acted. The generated functions
 * and the namespace methods (`creem.checkouts.create`,
 * `creem.subscriptions.*`, `creem.appPlans.activate`) compare it with the
 * entity they bill, and refuse the call when they differ, so a call never acts
 * on another entity than the one on screen: not after the resolver's default
 * changed, and not from a part or callback that outlived its widget. Optional,
 * so a call without it bills the resolved entity as before.
 */
export const expectedEntityArgs = {
  expectedEntityId: v.optional(v.string()),
};

export const checkoutCreateArgs = {
  ...expectedEntityArgs,
  productId: v.string(),
  successUrl: v.optional(v.string()),
  fallbackSuccessUrl: v.optional(v.string()),
  units: v.optional(v.number()),
  metadata: v.optional(v.record(v.string(), v.string())),
  discountCode: v.optional(v.string()),
  theme: v.optional(v.union(v.literal("light"), v.literal("dark"))),
};

/**
 * The billing entity a widget names, for the generated `uiModel` and
 * `checkouts.create`. Passed to the resolver as its request (`ApiResolveRequest`)
 * and kept out of {@link checkoutCreateArgs}, so a custom wrapper that spreads
 * its args into `creem.checkouts.create` never takes the entity from the
 * browser.
 */
export const entityRequestArgs = {
  entityId: v.optional(v.string()),
};

/** Convex arg validator for the generated `uiModel` query. */
export const uiModelArgs = entityRequestArgs;

/** Creem proration behaviors for paid-to-paid switches and unit changes. */
export const paidSubscriptionUpdateBehaviorValidator = v.union(
  v.literal("proration-charge-immediately"),
  v.literal("proration-charge"),
  v.literal("proration-none"),
  v.literal("period-end"),
);

/** Cancellation behaviors for paid-to-app-owned switches. */
export const appPlanUpdateBehaviorValidator = v.union(
  v.literal("period-end"),
  v.literal("immediate"),
);

/** Discriminator for the three mutually exclusive subscription update targets. */
export const subscriptionUpdateKindValidator = v.union(
  v.literal("plan"),
  v.literal("units"),
  v.literal("app-plan"),
);

/**
 * Convex arg validator for subscription updates.
 *
 * Convex requires top-level args to be a flat object, so the wire validator is
 * permissive and `kind` is the discriminator. The exported
 * {@link SubscriptionUpdateArgs} type is a real discriminated union — that is
 * what `creem.subscriptions.update` and the widgets are typed against, so
 * invalid combinations do not compile. The handler re-checks them at runtime
 * for callers that arrive over the wire.
 */
export const subscriptionUpdateArgs = {
  /**
   * - `"plan"` — switch to another paid Creem product (`productId` required)
   * - `"units"` — change the quantity on the current paid subscription (`units` required)
   * - `"app-plan"` — move to an app-owned plan (`appPlanId` required)
   */
  kind: subscriptionUpdateKindValidator,
  ...expectedEntityArgs,
  subscriptionId: v.optional(v.string()),
  productId: v.optional(v.string()),
  appPlanId: v.optional(v.string()),
  units: v.optional(v.number()),
  updateBehavior: v.optional(
    v.union(
      paidSubscriptionUpdateBehaviorValidator,
      appPlanUpdateBehaviorValidator,
    ),
  ),
};

/**
 * Subscription update arguments as a discriminated union.
 *
 * `"immediate"` is only reachable from `"app-plan"`, because a Creem
 * paid-to-paid switch cannot cancel immediately, and each variant carries
 * exactly one target.
 */
export type SubscriptionUpdateArgs = (
  | {
      kind: "plan";
      subscriptionId?: string;
      /**
       * Target Creem product. A plan switch keeps the current quantity — send a
       * separate `kind: "units"` update to change it, because Creem applies a
       * product upgrade and a quantity change as distinct operations.
       */
      productId: string;
      updateBehavior?: Infer<typeof paidSubscriptionUpdateBehaviorValidator>;
    }
  | {
      kind: "units";
      subscriptionId?: string;
      /** New quantity for the active unit-based subscription. */
      units: number;
      updateBehavior?: Infer<typeof paidSubscriptionUpdateBehaviorValidator>;
    }
  | {
      kind: "app-plan";
      subscriptionId?: string;
      /** Target app-owned catalog plan (free, trial, or custom). */
      appPlanId: string;
      updateBehavior?: Infer<typeof appPlanUpdateBehaviorValidator>;
    }
) & {
  /** See {@link expectedEntityArgs}. */
  expectedEntityId?: string;
};

/** Permissive wire shape accepted by the generated `subscriptions.update` mutation. */
export type SubscriptionUpdateWireArgs = ObjectType<
  typeof subscriptionUpdateArgs
>;

/**
 * Narrow permissive wire args into the discriminated union.
 *
 * Rejects a variant that is missing its target or carries a behavior the
 * variant does not support — the guarantees the validator itself cannot
 * express.
 */
export const parseSubscriptionUpdateArgs = (
  args: SubscriptionUpdateWireArgs,
): SubscriptionUpdateArgs => {
  const target = parseSubscriptionUpdateTarget(args);
  return args.expectedEntityId === undefined
    ? target
    : { ...target, expectedEntityId: args.expectedEntityId };
};

const parseSubscriptionUpdateTarget = (
  args: SubscriptionUpdateWireArgs,
): SubscriptionUpdateArgs => {
  const paidBehaviors = new Set([
    "proration-charge-immediately",
    "proration-charge",
    "proration-none",
    "period-end",
  ]);

  switch (args.kind) {
    case "plan": {
      if (!args.productId) {
        throw new Error('kind: "plan" requires productId');
      }
      if (args.appPlanId) {
        throw new Error('kind: "plan" cannot also set appPlanId');
      }
      if (args.units !== undefined) {
        throw new Error(
          'kind: "plan" cannot also set units — send a separate kind: "units" update',
        );
      }
      if (args.updateBehavior && !paidBehaviors.has(args.updateBehavior)) {
        throw new Error(
          `updateBehavior: "${args.updateBehavior}" is not valid for a paid plan switch`,
        );
      }
      return {
        kind: "plan",
        productId: args.productId,
        ...(args.subscriptionId ? { subscriptionId: args.subscriptionId } : {}),
        ...(args.updateBehavior
          ? {
              updateBehavior: args.updateBehavior as Infer<
                typeof paidSubscriptionUpdateBehaviorValidator
              >,
            }
          : {}),
      };
    }
    case "units": {
      if (args.units === undefined) {
        throw new Error('kind: "units" requires units');
      }
      if (args.productId || args.appPlanId) {
        throw new Error('kind: "units" cannot also set productId or appPlanId');
      }
      if (args.updateBehavior && !paidBehaviors.has(args.updateBehavior)) {
        throw new Error(
          `updateBehavior: "${args.updateBehavior}" is not valid for a unit update`,
        );
      }
      return {
        kind: "units",
        units: args.units,
        ...(args.subscriptionId ? { subscriptionId: args.subscriptionId } : {}),
        ...(args.updateBehavior
          ? {
              updateBehavior: args.updateBehavior as Infer<
                typeof paidSubscriptionUpdateBehaviorValidator
              >,
            }
          : {}),
      };
    }
    case "app-plan": {
      if (!args.appPlanId) {
        throw new Error('kind: "app-plan" requires appPlanId');
      }
      if (args.productId || args.units !== undefined) {
        throw new Error('kind: "app-plan" cannot also set productId or units');
      }
      if (
        args.updateBehavior &&
        args.updateBehavior !== "period-end" &&
        args.updateBehavior !== "immediate"
      ) {
        throw new Error(
          `updateBehavior: "${args.updateBehavior}" is not valid for an app-plan switch`,
        );
      }
      return {
        kind: "app-plan",
        appPlanId: args.appPlanId,
        ...(args.subscriptionId ? { subscriptionId: args.subscriptionId } : {}),
        ...(args.updateBehavior
          ? {
              updateBehavior: args.updateBehavior as Infer<
                typeof appPlanUpdateBehaviorValidator
              >,
            }
          : {}),
      };
    }
  }
};

/**
 * Convex arg validator for subscription cancellation.
 *
 * Matches the args sent by `<Subscription.Root>` cancel button.
 */
export const subscriptionCancelArgs = {
  ...expectedEntityArgs,
  subscriptionId: v.optional(v.string()),
  revokeImmediately: v.optional(v.boolean()),
};

/**
 * Convex arg validator for subscription resume.
 *
 * Matches the args sent by `<Subscription.Root>` resume button.
 */
export const subscriptionResumeArgs = {
  ...expectedEntityArgs,
  subscriptionId: v.optional(v.string()),
};

export const subscriptionCancelScheduledUpdateArgs = {
  ...expectedEntityArgs,
  subscriptionId: v.optional(v.string()),
};

/**
 * Convex arg validator for subscription pause.
 *
 * Matches the args sent by `<Subscription.Root>` pause button.
 */
export const subscriptionPauseArgs = {
  ...expectedEntityArgs,
  subscriptionId: v.optional(v.string()),
};

/**
 * Convex arg validator for app-owned plan activation.
 *
 * Matches the args sent by `<Subscription.Root>` for `category: "free"`,
 * `category: "trial"`, and other custom app-owned plans.
 */
export const appPlanActivateArgs = {
  ...expectedEntityArgs,
  planId: v.string(),
};

/**
 * Convex arg validator for the generated `credits.getBalance`, which creates
 * the entity's default credits account when it has none.
 */
export const creditsGetBalanceArgs = {
  ...expectedEntityArgs,
};

/**
 * Convex arg validator for transaction history search.
 *
 * Matches the args sent by `<BillingHistory>` widgets.
 */
export const transactionsSearchArgs = {
  orderId: v.optional(v.string()),
  productId: v.optional(v.string()),
  pageNumber: v.optional(v.number()),
  pageSize: v.optional(v.number()),
};

/**
 * Convex arg validator for listing the current entity's default credit entries.
 *
 * The account is resolved server-side and cannot be selected by the client.
 */
export const creditsListEntriesArgs = {
  limit: v.optional(v.number()),
  startingAfter: v.optional(v.string()),
};

/**
 * Convex arg validator for reading the billing entity's Creem customer email.
 *
 * Matches the args sent by `<BillingEmail>`. `expectedEntityId` is the entity
 * the caller displays (`uiModel.snapshot.entityId`). It does not select the
 * entity: the server resolves that itself and answers `"entity-changed"` when
 * the two differ.
 */
export const customersBillingEmailArgs = {
  expectedEntityId: v.string(),
};

/**
 * Convex arg validator for changing the billing entity's Creem customer email.
 *
 * Matches the args sent by `<BillingEmail>`. As with
 * {@link customersBillingEmailArgs}, `expectedEntityId` only guards against
 * saving into an entity other than the one the form showed.
 */
export const customersUpdateBillingEmailArgs = {
  expectedEntityId: v.string(),
  email: v.string(),
};

// ── Derived TypeScript types ──────────────────────────────────────────

export type CheckoutCreateArgs = ObjectType<typeof checkoutCreateArgs>;
export type SubscriptionCancelArgs = ObjectType<typeof subscriptionCancelArgs>;
export type SubscriptionResumeArgs = ObjectType<typeof subscriptionResumeArgs>;
export type SubscriptionCancelScheduledUpdateArgs = ObjectType<
  typeof subscriptionCancelScheduledUpdateArgs
>;
export type SubscriptionPauseArgs = ObjectType<typeof subscriptionPauseArgs>;
export type AppPlanActivateArgs = ObjectType<typeof appPlanActivateArgs>;
export type CreditsGetBalanceArgs = ObjectType<typeof creditsGetBalanceArgs>;
export type TransactionsSearchArgs = ObjectType<typeof transactionsSearchArgs>;
export type CreditsListEntriesArgs = ObjectType<typeof creditsListEntriesArgs>;
export type CustomersBillingEmailArgs = ObjectType<
  typeof customersBillingEmailArgs
>;
export type CustomersUpdateBillingEmailArgs = ObjectType<
  typeof customersUpdateBillingEmailArgs
>;

export type RecurringCycleFromValidator = Infer<typeof recurringCycleValidator>;
export type PaymentRecoveryStateFromValidator = Infer<
  typeof paymentRecoveryStateValidator
>;
export type AvailableActionFromValidator = Infer<
  typeof availableActionValidator
>;
/**
 * One Creem recurring subscription in the billing snapshot.
 *
 * An entity can hold several at once, such as a base plan plus add-ons.
 */
export type BillingSnapshotSubscription = Infer<
  typeof billingSnapshotSubscriptionValidator
>;
/**
 * One Creem order in the billing snapshot.
 *
 * Subscription checkouts create orders too, but only one-time orders surface as
 * owned access.
 */
export type BillingSnapshotOrder = Infer<typeof billingSnapshotOrderValidator>;
/**
 * A current or scheduled app-owned plan (free, no-card trial, custom) recorded
 * by the component.
 *
 * These have no Creem subscription behind them.
 */
export type AppPlanAssignment = Infer<typeof appPlanAssignmentValidator>;
/**
 * A historical record that an entity activated an app-owned plan.
 *
 * Backs the once-per-entity eligibility rule.
 */
export type AppPlanActivation = Infer<typeof appPlanActivationValidator>;
/**
 * A pending app-side period-end change: the target plan or unit count and when
 * it applies.
 *
 * Undo it with `subscriptions.cancelScheduledUpdate`.
 */
export type ScheduledSubscriptionUpdate = Infer<
  typeof scheduledSubscriptionUpdateValidator
>;
/**
 * One derived entry in `snapshot.access`, flattening a subscription, a paid
 * one-time order, or an app-plan assignment into a single shape.
 */
export type BillingAccessItem = Infer<typeof billingAccessItemValidator>;
/**
 * The complete billing state for one entity: Creem subscriptions and orders, the
 * component's own app-plan assignments, and the derived `access` list.
 *
 * `access` is recomputed on every read from the other three, so treat it as a
 * read model rather than a source of truth.
 */
export type BillingSnapshot = Infer<typeof billingSnapshotValidator>;
/**
 * A Creem product as synced into Convex: price, currency, interval, and display
 * fields.
 *
 * Widgets resolve card prices from these rows rather than calling Creem.
 */
export type ConnectedProduct = Infer<typeof connectedProductValidator>;
/**
 * The entity's active subscription as the widget model sees it, including the
 * resolved plan, unit count, and scheduled-change state.
 */
export type ConnectedActiveSubscription = Infer<
  typeof connectedActiveSubscriptionValidator
>;
/**
 * The signed-in user as passed to `getBillingModel`, used for checkout
 * prefill.
 */
export type ConnectedBillingUser = Infer<typeof connectedBillingUserValidator>;
/**
 * A single row of Creem transaction history as returned by `transactions.search`.
 */
export type ConnectedTransaction = Infer<typeof connectedTransactionValidator>;
/**
 * Cursor state for a paginated Creem list response.
 */
export type ConnectedPagination = Infer<typeof connectedPaginationValidator>;
/**
 * One page of transaction history, plus the cursor state for the next page.
 */
export type ConnectedTransactionList = Infer<
  typeof connectedTransactionListValidator
>;
/**
 * An entity's Customer Credits balance for one account.
 */
export type CreditBalance = Infer<typeof creditBalanceValidator>;
/**
 * A single credit ledger entry: the amount, its reference, and when it landed.
 */
export type CreditEntry = Infer<typeof creditEntryValidator>;
/**
 * One page of credit ledger entries plus whether more remain.
 */
export type CreditEntryList = Infer<typeof creditEntryListValidator>;
/**
 * The billing entity's Creem customer email, or `"no-customer"` before the
 * first checkout.
 */
export type BillingEmailResult = Infer<typeof billingEmailResultValidator>;
/**
 * What the generated billing email actions return: a {@link BillingEmailResult}
 * or `"entity-changed"` when the resolved entity no longer matches the caller's.
 */
export type BillingEmailActionResult = Infer<
  typeof billingEmailActionResultValidator
>;
