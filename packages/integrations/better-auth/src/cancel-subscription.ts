import { APIError, createAuthEndpoint, getSessionFromCtx } from "better-auth/api";
import { type GenericEndpointContext, logger } from "better-auth";
import { Creem } from "creem";
import { z } from "zod";
import { resolveOwnedSubscription } from "./ownership.js";
import type { CreemOptions, SubscriptionRecord } from "./types.js";
import type {
  CancelSubscriptionInput,
  CancelSubscriptionResponse,
} from "./cancel-subscription-types.js";

export const CancelSubscriptionParams = z.object({
  id: z.string().optional(),
});

export type CancelSubscriptionParams = z.infer<typeof CancelSubscriptionParams>;

// Re-export types for convenience
export type { CancelSubscriptionInput, CancelSubscriptionResponse };

const createCancelSubscriptionHandler = (creem: Creem, options: CreemOptions) => {
  return async (ctx: GenericEndpointContext) => {
    const body = (ctx.body || {}) as CancelSubscriptionParams;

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

      let subscriptionId: string;

      if (body.id) {
        ({ id: subscriptionId } = await resolveOwnedSubscription(creem, body.id, userId, records));
      } else {
        // Find an active subscription (active, trialing, or any non-expired subscription)
        const activeSubscription = records.find(
          (sub) =>
            sub.status === "active" ||
            sub.status === "trialing" ||
            sub.status === "unpaid" ||
            sub.status === "past_due",
        );

        if (!activeSubscription?.creemSubscriptionId) {
          throw new APIError("NOT_FOUND", {
            message: records.length
              ? "No active subscription found for this user"
              : "No subscription found for this user",
          });
        }

        subscriptionId = activeSubscription.creemSubscriptionId;
      }

      logger.debug(`[creem] Cancelling subscription: ${subscriptionId}`);

      await creem.subscriptions.cancel({ id: subscriptionId, cancelSubscriptionRequestEntity: {} });

      return ctx.json({
        success: true,
        message: "Subscription cancelled successfully",
      });
    } catch (error) {
      if (error instanceof APIError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[creem] Failed to cancel subscription: ${message}`);
      throw new APIError("INTERNAL_SERVER_ERROR", { message: "Failed to cancel subscription" });
    }
  };
};

/**
 * Creates the cancel subscription endpoint for the Creem plugin.
 *
 * This endpoint cancels an active subscription. The subscription will be
 * canceled immediately or at the end of the current billing period,
 * depending on your Creem settings.
 *
 * **Behavior:**
 * - With an `id`, that subscription is canceled if it belongs to the signed-in user:
 *   it is stored for the user, or its `referenceId` metadata is the user's ID.
 *   Otherwise the endpoint returns a 404.
 * - Without an `id`, the endpoint finds the user's active subscription. This needs
 *   database persistence (persistSubscriptions: true).
 *
 * @param creem - The Creem client instance
 * @param options - Plugin configuration options
 * @returns BetterAuth endpoint configuration
 *
 * @endpoint POST /creem/cancel-subscription
 *
 * @example
 * Client-side usage with database persistence enabled (id is optional):
 * ```typescript
 * // Cancels the authenticated user's active subscription
 * const { data, error } = await authClient.creem.cancelSubscription({});
 *
 * if (data?.success) {
 *   console.log(data.message); // "Subscription cancelled successfully"
 * }
 * ```
 *
 * @example
 * Client-side usage with explicit subscription ID:
 * ```typescript
 * const { data, error } = await authClient.creem.cancelSubscription({
 *   id: "sub_abc123"
 * });
 *
 * if (data?.success) {
 *   console.log(data.message); // "Subscription cancelled successfully"
 * }
 * ```
 */
export const createCancelSubscriptionEndpoint = (creem: Creem, options: CreemOptions) => {
  return createAuthEndpoint(
    "/creem/cancel-subscription",
    {
      method: "POST",
      body: CancelSubscriptionParams,
    },
    createCancelSubscriptionHandler(creem, options),
  );
};
