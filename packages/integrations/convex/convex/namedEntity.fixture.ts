// Test-only functions for `namedEntity.test.ts`: the generated functions for a
// widget that names a billing entity, and the `expectedEntityId` checks. The Convex CLI
// skips files with more than one dot, so this module is never deployed.
// The source, not the built package, so the test checks this checkout.
import {
  Creem,
  checkoutCreateArgs,
  subscriptionCancelArgs,
  type ApiResolver,
} from "../src/client/index.js";
import { ConvexError, v } from "convex/values";
import { components } from "./_generated/api.js";
import { action, internalQuery, mutation } from "./_generated/server.js";
import { makeFunctionReference } from "convex/server";

// A resolver gets only `runQuery`, so it reads the identity through a query.
export const callerId = internalQuery({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => (await ctx.auth.getUserIdentity())?.subject ?? null,
});
const callerIdRef = makeFunctionReference<
  "query",
  Record<string, never>,
  string | null
>("namedEntity.fixture:callerId");

export const creem = new Creem(components.creem, {
  apiKey: "test_key",
  webhookSecret: "test_secret",
});

// The caller's default entity: their own unless a test moves it, as an app's
// active organization can move while a widget waits.
let defaultEntityId: string | undefined;
export const moveDefaultEntity = (next: string | undefined) => {
  defaultEntityId = next;
};

// The caller bills their default entity, and may name `org_2`.
const resolve: ApiResolver = async (ctx, request) => {
  const userId = await ctx.runQuery(callerIdRef, {});
  if (!userId) return null;
  const entityId = request?.entityId ?? defaultEntityId ?? userId;
  if (
    entityId !== userId &&
    entityId !== "org_2" &&
    entityId !== defaultEntityId
  ) {
    throw new ConvexError("Not a billing admin of this entity");
  }
  return { userId, email: "a@b.com", entityId };
};

// A resolver written before `entityId` existed: it ignores the request.
const resolveDefaultOnly: ApiResolver = async (ctx) => {
  const userId = await ctx.runQuery(callerIdRef, {});
  if (!userId) return null;
  return { userId, email: "a@b.com", entityId: userId };
};

const named = creem.api({ resolve });
const defaultOnly = creem.api({ resolve: resolveDefaultOnly });

export const uiModel = named.uiModel;
export const checkoutsCreate = named.checkouts.create;
export const defaultOnlyUiModel = defaultOnly.uiModel;
export const defaultOnlyCheckoutsCreate = defaultOnly.checkouts.create;
export const defaultOnlySubscriptionsCancel = defaultOnly.subscriptions.cancel;
export const subscriptionsUpdate = named.subscriptions.update;
export const subscriptionsCancel = named.subscriptions.cancel;
export const subscriptionsResume = named.subscriptions.resume;
export const subscriptionsPause = named.subscriptions.pause;
export const subscriptionsCancelScheduledUpdate =
  named.subscriptions.cancelScheduledUpdate;
export const plansActivate = named.plans.activate;
export const creditsGetBalance = named.credits.getBalance;

// A custom wrapper on the shared validator that spreads its args into the
// namespace method, as the docs show: it gets the same check.
export const customCancel = mutation({
  args: subscriptionCancelArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Not authenticated");
    await creem.subscriptions.cancel(ctx, {
      entityId: defaultEntityId ?? identity.subject,
      ...args,
    });
    return null;
  },
});

// A custom wrapper that keeps only `checkoutCreateArgs`.
export const customCheckout = action({
  args: checkoutCreateArgs,
  returns: v.object({ url: v.string() }),
  handler: async () => ({ url: "https://creem.io/custom" }),
});
