// Test-only functions for `namedEntity.test.ts`: the generated `uiModel` and
// `checkouts.create` for a widget that names a billing entity. The Convex CLI
// skips files with more than one dot, so this module is never deployed.
// The source, not the built package, so the test checks this checkout.
import {
  Creem,
  checkoutCreateArgs,
  type ApiResolver,
} from "../src/client/index.js";
import { ConvexError, v } from "convex/values";
import { components } from "./_generated/api.js";
import { action, internalQuery } from "./_generated/server.js";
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

// The caller bills their own entity by default, and may name `org_2`.
const resolve: ApiResolver = async (ctx, request) => {
  const userId = await ctx.runQuery(callerIdRef, {});
  if (!userId) return null;
  const entityId = request?.entityId ?? userId;
  if (entityId !== userId && entityId !== "org_2") {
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

// A custom wrapper that keeps only `checkoutCreateArgs`.
export const customCheckout = action({
  args: checkoutCreateArgs,
  returns: v.object({ url: v.string() }),
  handler: async () => ({ url: "https://creem.io/custom" }),
});
