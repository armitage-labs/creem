import { APIError, createAuthEndpoint, getSessionFromCtx } from "better-auth/api";
import { type GenericEndpointContext, logger } from "better-auth";
import { Creem } from "creem";
import { z } from "zod";
import type { CreemOptions } from "./types.js";
import { resolveSuccessUrl } from "./utils.js";
import type { CreateCheckoutInput, CreateCheckoutResponse } from "./checkout-types.js";

const CustomFieldInputSchema = z.object({
  type: z.enum(["text", "checkbox"]),
  key: z.string().max(200),
  label: z.string().max(50),
  optional: z.boolean().optional(),
  text: z.object({ maxLength: z.number().optional(), minLength: z.number().optional() }).optional(),
  checkbox: z.object({ label: z.string().optional() }).optional(),
});

export const CheckoutParams = z.object({
  productId: z.string(),
  requestId: z.string().optional(),
  units: z.number().positive().optional(),
  discountCode: z.string().optional(),
  customer: z
    .object({
      email: z.string().email().optional(),
    })
    .optional(),
  customFields: z.array(CustomFieldInputSchema).max(3).optional(),
  customField: z.array(CustomFieldInputSchema).max(3).optional(),
  successUrl: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  redirect: z.boolean().optional().default(false),
});

export type CheckoutParams = z.infer<typeof CheckoutParams>;

// Re-export types for convenience
export type { CreateCheckoutInput, CreateCheckoutResponse };

/**
 * Check if a user has already used a trial period.
 * Used for automatic trial abuse prevention.
 *
 * @returns true if user has used a trial, false otherwise (or if check fails)
 */
async function checkUserHadTrial(
  ctx: GenericEndpointContext,
  userId: string,
  options: CreemOptions,
): Promise<boolean> {
  // Skip check if persistence is disabled
  const shouldPersist = options.persistSubscriptions !== false;
  if (!shouldPersist) {
    return false;
  }

  try {
    const user = await ctx.context.adapter.findOne<{
      id: string;
      hadTrial?: boolean;
    }>({
      model: "user",
      where: [{ field: "id", value: userId }],
    });

    return user?.hadTrial === true;
  } catch (error) {
    // If check fails, allow the checkout to proceed (fail open)
    // The trial abuse prevention is a convenience feature, not a security feature
    logger.warn(`[creem] Failed to check hadTrial status for user ${userId}`);
    return false;
  }
}

/**
 * Metadata keys only the plugin may set. `referenceId` links the checkout to a
 * user and `skipTrial` reflects their trial history, so both come from the session.
 */
const RESERVED_METADATA_KEYS = new Set(["referenceId", "skipTrial"]);

function withoutReservedMetadata(metadata?: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(metadata ?? {}).filter(([key]) => !RESERVED_METADATA_KEYS.has(key)),
  );
}

const createCheckoutHandler = (creem: Creem, options: CreemOptions) => {
  return async (ctx: GenericEndpointContext) => {
    const body = ctx.body as CheckoutParams;

    if (!options.apiKey) {
      throw new APIError("INTERNAL_SERVER_ERROR", {
        message:
          "Creem API key is not configured. Please set the apiKey option when initializing the Creem plugin.",
      });
    }

    try {
      const session = await getSessionFromCtx(ctx);

      logger.debug(
        `[creem] Checkout: user=${session?.user?.id || "anonymous"}, product=${body.productId}`,
      );

      // Check if user has already used a trial (trial abuse prevention)
      let userHadTrial = false;
      if (session?.user?.id) {
        userHadTrial = await checkUserHadTrial(ctx, session.user.id, options);
        if (userHadTrial) {
          logger.info(
            `[creem] User ${session.user.id} has already used a trial - skipTrial flag will be set`,
          );
        }
      }

      const customFields = body.customFields ?? body.customField;

      const checkout = await creem.checkouts.create({
        productId: body.productId,
        requestId: body.requestId,
        units: body.units,
        discountCode: body.discountCode,
        customer: session?.user?.email
          ? { email: session.user.email }
          : body.customer?.email
            ? { email: body.customer.email }
            : undefined,
        customFields,
        successUrl: resolveSuccessUrl(body.successUrl || options.defaultSuccessUrl, ctx),
        metadata: {
          ...withoutReservedMetadata(body.metadata),
          ...(session?.user?.id && {
            referenceId: session.user.id,
          }),
          // Trial abuse prevention: signal to Creem that this user has already had a trial
          // Creem will use this to skip the trial period for returning users
          ...(userHadTrial && {
            skipTrial: true,
          }),
        },
      });

      if (!checkout.checkoutUrl) {
        throw new APIError("INTERNAL_SERVER_ERROR", {
          message: "Checkout did not return a URL",
        });
      }

      logger.debug(`[creem] Checkout created: ${checkout.checkoutUrl}`);

      return ctx.json({
        url: checkout.checkoutUrl,
        // No redirect by default; opt in with { redirect: true }
        redirect: !!body.redirect,
      });
    } catch (error) {
      if (error instanceof APIError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[creem] Failed to create checkout: ${message}`);
      throw new APIError("INTERNAL_SERVER_ERROR", { message: "Failed to create checkout" });
    }
  };
};

/**
 * Creates the checkout endpoint for the Creem plugin.
 *
 * This endpoint handles creating Creem checkout sessions for authenticated users.
 * It automatically includes the user's session information and redirects to the checkout URL.
 *
 * @param creem - The Creem client instance
 * @param options - Plugin configuration options
 * @returns BetterAuth endpoint configuration
 *
 * @endpoint POST /creem/create-checkout
 *
 * @example
 * Client-side usage:
 * ```typescript
 * // Handle navigation yourself (redirect defaults to false)
 * const { data, error } = await authClient.creem.createCheckout({
 *   productId: "prod_abc123",
 *   units: 1,
 *   successUrl: "/thank-you"
 * });
 *
 * if (data?.url) {
 *   window.location.href = data.url;
 * }
 *
 * // Or let better-auth redirect to the checkout URL automatically
 * const { data, error } = await authClient.creem.createCheckout({
 *   productId: "prod_abc123",
 *   redirect: true,
 * });
 * ```
 */
export const createCheckoutEndpoint = (creem: Creem, options: CreemOptions) => {
  return createAuthEndpoint(
    "/creem/create-checkout",
    {
      method: "POST",
      body: CheckoutParams,
    },
    createCheckoutHandler(creem, options),
  );
};
