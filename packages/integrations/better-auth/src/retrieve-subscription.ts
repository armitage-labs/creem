import { APIError, createAuthEndpoint, getSessionFromCtx } from "better-auth/api";
import { type GenericEndpointContext, logger } from "better-auth";
import { Creem } from "creem";
import { z } from "zod";
import { resolveOwnedSubscription } from "./ownership.js";
import type { CreemOptions, SubscriptionRecord } from "./types.js";
import type { RetrieveSubscriptionInput, SubscriptionData } from "./retrieve-subscription-types.js";

export const RetrieveSubscriptionParams = z.object({
  id: z.string().optional(),
});

export type RetrieveSubscriptionParams = z.infer<typeof RetrieveSubscriptionParams>;

// Re-export types for convenience
export type { RetrieveSubscriptionInput, SubscriptionData };

const createRetrieveSubscriptionHandler = (creem: Creem, options: CreemOptions) => {
  return async (ctx: GenericEndpointContext) => {
    const body = (ctx.body || {}) as RetrieveSubscriptionParams;

    if (!options.apiKey) {
      throw new APIError("INTERNAL_SERVER_ERROR", {
        message:
          "Creem API key is not configured. Please set the apiKey option when initializing the Creem plugin.",
      });
    }

    try {
      const session = await getSessionFromCtx(ctx);

      if (!session?.user?.id) {
        throw new APIError("BAD_REQUEST", { message: "User must be logged in" });
      }

      const userId = session.user.id;
      const shouldPersist = options.persistSubscriptions !== false;

      if (!shouldPersist && !body.id) {
        throw new APIError("BAD_REQUEST", {
          message: "Subscription ID is required when database persistence is disabled",
        });
      }

      const records = shouldPersist
        ? await ctx.context.adapter.findMany<SubscriptionRecord>({
            model: "creem_subscription",
            where: [{ field: "referenceId", value: userId }],
          })
        : [];

      const requestedId = body.id || records[0]?.creemSubscriptionId;
      if (!requestedId) {
        throw new APIError("NOT_FOUND", { message: "No subscription found for this user" });
      }

      const owned = await resolveOwnedSubscription(creem, requestedId, userId, records);

      logger.debug(`[creem] Retrieving subscription: ${owned.id}`);

      const subscription =
        owned.subscription ?? (await creem.subscriptions.get({ subscriptionId: owned.id }));

      return ctx.json(subscription);
    } catch (error) {
      if (error instanceof APIError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[creem] Failed to retrieve subscription: ${message}`);
      throw new APIError("INTERNAL_SERVER_ERROR", { message: "Failed to retrieve subscription" });
    }
  };
};

/**
 * Creates the retrieve subscription endpoint for the Creem plugin.
 *
 * This endpoint retrieves detailed information about a subscription,
 * including its status, product details, customer information, and billing dates.
 *
 * **Behavior:**
 * - With an `id`, that subscription is returned if it belongs to the signed-in user:
 *   it is stored for the user, or its `referenceId` metadata is the user's ID.
 *   Otherwise the endpoint returns a 404.
 * - Without an `id`, the endpoint returns the user's stored subscription. This needs
 *   database persistence (persistSubscriptions: true).
 *
 * @param creem - The Creem client instance
 * @param options - Plugin configuration options
 * @returns BetterAuth endpoint configuration
 *
 * @endpoint POST /creem/retrieve-subscription
 *
 * @example
 * Client-side usage with database persistence enabled (id is optional):
 * ```typescript
 * // Retrieves the authenticated user's subscription
 * const { data, error } = await authClient.creem.retrieveSubscription({});
 *
 * if (data) {
 *   console.log(`Status: ${data.status}`);
 *   console.log(`Product: ${data.product.name}`);
 *   console.log(`Period ends: ${data.currentPeriodEndDate}`);
 * }
 * ```
 *
 * @example
 * Client-side usage with explicit subscription ID:
 * ```typescript
 * const { data, error } = await authClient.creem.retrieveSubscription({
 *   id: "sub_abc123"
 * });
 *
 * if (data) {
 *   console.log(`Status: ${data.status}`);
 *   console.log(`Product: ${data.product.name}`);
 *   console.log(`Period ends: ${data.currentPeriodEndDate}`);
 * }
 * ```
 */
export const createRetrieveSubscriptionEndpoint = (creem: Creem, options: CreemOptions) => {
  return createAuthEndpoint(
    "/creem/retrieve-subscription",
    {
      method: "POST",
      body: RetrieveSubscriptionParams,
    },
    createRetrieveSubscriptionHandler(creem, options),
  );
};
