import { createAuthEndpoint } from "better-auth/api";
import { type GenericEndpointContext, logger } from "better-auth";
import type { NormalizedWebhookEvent } from "@creem_io/webhook-types";
import type { CreemOptions } from "./types.js";
import { generateSignature, parseWebhookEvent } from "./utils.js";
import {
  onCheckoutCompleted,
  onSubscriptionActive,
  onSubscriptionTrialing,
  onSubscriptionCanceled,
  onSubscriptionScheduledCancel,
  onSubscriptionPaid,
  onSubscriptionExpired,
  onSubscriptionUnpaid,
  onSubscriptionUpdate,
  onSubscriptionPastDue,
  onSubscriptionPaused,
} from "./hooks.js";

// Typed as a record so that a new event type in webhook-types fails the type check here.
const handledEvents: Record<NormalizedWebhookEvent["eventType"], true> = {
  "checkout.completed": true,
  "refund.created": true,
  "dispute.created": true,
  "subscription.active": true,
  "subscription.trialing": true,
  "subscription.canceled": true,
  "subscription.scheduled_cancel": true,
  "subscription.paid": true,
  "subscription.expired": true,
  "subscription.unpaid": true,
  "subscription.update": true,
  "subscription.past_due": true,
  "subscription.paused": true,
};
const handledEventTypes = new Set(Object.keys(handledEvents));

/**
 * Better Auth ignores the `{ status }` argument of `ctx.json()` and answers 200. Only
 * `ctx.setStatus()` changes the HTTP status, which is what makes CREEM retry a delivery.
 */
const respondWithError = (ctx: GenericEndpointContext, status: 400 | 500, error: string) => {
  ctx.setStatus(status);
  return ctx.json({ error });
};

const createWebhookHandler = (options: CreemOptions) => {
  return async (ctx: GenericEndpointContext) => {
    try {
      if (!ctx.request) {
        return respondWithError(ctx, 400, "Request is required");
      }

      const buf = await ctx.request.text();

      const signature = ctx.request.headers.get("creem-signature");

      if (!options.webhookSecret) {
        logger.error("[creem] Webhook secret is not configured");
        return respondWithError(ctx, 400, "Webhook secret is not configured");
      }

      const computedSignature = await generateSignature(buf, options.webhookSecret);
      if (computedSignature !== signature) {
        return respondWithError(ctx, 400, "Invalid signature");
      }

      logger.debug("[creem] Webhook signature verified");

      // An endpoint without an event filter receives every CREEM event. Acknowledge the ones this
      // plugin does not handle, or CREEM would retry them and report the endpoint as down.
      const eventType: unknown = JSON.parse(buf)?.eventType;
      if (typeof eventType === "string" && !handledEventTypes.has(eventType)) {
        logger.debug(`[creem] Ignoring webhook event type: ${eventType}`);
        return ctx.json({ message: "Webhook received" });
      }

      const event = parseWebhookEvent(buf);

      logger.debug(`[creem] Webhook event received: ${event.eventType} (id: ${event.id})`);

      // A failed database write must not hold back the application's own callbacks. Remember it, and
      // answer 500 once they ran so that CREEM delivers the event again.
      let persistenceFailed = false;
      const persist = async <T>(write: Promise<T>): Promise<T | undefined> => {
        try {
          return await write;
        } catch {
          // Already logged where it failed.
          persistenceFailed = true;
          return undefined;
        }
      };

      // TypeScript now knows the exact event type in each case
      // The parsed event from Creem webhooks always has expanded objects
      // We flatten the structure for easier destructuring in callbacks
      //
      // All user-facing callbacks are awaited so async work (DB writes, API calls)
      // completes before the response returns. Without await, serverless runtimes
      // (Cloudflare Workers, Vercel Edge) terminate the worker and silently drop
      // the pending Promise.
      switch (event.eventType) {
        case "checkout.completed":
          await persist(onCheckoutCompleted(ctx, event, options));
          await options.onCheckoutCompleted?.(
            {
              webhookEventType: event.eventType,
              webhookId: event.id,
              webhookCreatedAt: event.created_at,
              ...event.object,
            },
            ctx,
          );
          break;

        case "refund.created":
          await options.onRefundCreated?.(
            {
              webhookEventType: event.eventType,
              webhookId: event.id,
              webhookCreatedAt: event.created_at,
              ...event.object,
            },
            ctx,
          );
          break;

        case "dispute.created":
          await options.onDisputeCreated?.(
            {
              webhookEventType: event.eventType,
              webhookId: event.id,
              webhookCreatedAt: event.created_at,
              ...event.object,
            },
            ctx,
          );
          break;

        case "subscription.active":
          if ((await persist(onSubscriptionActive(ctx, event, options))) !== false) {
            await options.onGrantAccess?.(
              {
                reason: "subscription_active",
                ...event.object,
              },
              ctx,
            );
          }
          await options.onSubscriptionActive?.(
            {
              webhookEventType: event.eventType,
              webhookId: event.id,
              webhookCreatedAt: event.created_at,
              ...event.object,
            },
            ctx,
          );
          break;

        case "subscription.trialing":
          if ((await persist(onSubscriptionTrialing(ctx, event, options))) !== false) {
            await options.onGrantAccess?.(
              {
                reason: "subscription_trialing",
                ...event.object,
              },
              ctx,
            );
          }
          await options.onSubscriptionTrialing?.(
            {
              webhookEventType: event.eventType,
              webhookId: event.id,
              webhookCreatedAt: event.created_at,
              ...event.object,
            },
            ctx,
          );

          break;
        case "subscription.canceled":
          await persist(onSubscriptionCanceled(ctx, event, options));
          await options.onRevokeAccess?.({ reason: "subscription_canceled", ...event.object }, ctx);
          await options.onSubscriptionCanceled?.(
            {
              webhookEventType: event.eventType,
              webhookId: event.id,
              webhookCreatedAt: event.created_at,
              ...event.object,
            },
            ctx,
          );
          break;

        case "subscription.scheduled_cancel":
          if ((await onSubscriptionScheduledCancel(ctx, event, options)) === false) break;
          await options.onSubscriptionScheduledCancel?.(
            {
              webhookEventType: event.eventType,
              webhookId: event.id,
              webhookCreatedAt: event.created_at,
              ...event.object,
            },
            ctx,
          );
          break;

        case "subscription.paid":
          if ((await persist(onSubscriptionPaid(ctx, event, options))) !== false) {
            await options.onGrantAccess?.(
              {
                reason: "subscription_paid",
                ...event.object,
              },
              ctx,
            );
          }
          await options.onSubscriptionPaid?.(
            {
              webhookEventType: event.eventType,
              webhookId: event.id,
              webhookCreatedAt: event.created_at,
              ...event.object,
            },
            ctx,
          );
          break;

        case "subscription.expired":
          await persist(onSubscriptionExpired(ctx, event, options));
          await options.onRevokeAccess?.(
            {
              reason: "subscription_expired",
              ...event.object,
            },
            ctx,
          );
          await options.onSubscriptionExpired?.(
            {
              webhookEventType: event.eventType,
              webhookId: event.id,
              webhookCreatedAt: event.created_at,
              ...event.object,
            },
            ctx,
          );
          break;

        case "subscription.unpaid":
          await persist(onSubscriptionUnpaid(ctx, event, options));
          await options.onSubscriptionUnpaid?.(
            {
              webhookEventType: event.eventType,
              webhookId: event.id,
              webhookCreatedAt: event.created_at,
              ...event.object,
            },
            ctx,
          );
          break;

        case "subscription.update":
          await persist(onSubscriptionUpdate(ctx, event, options));
          await options.onSubscriptionUpdate?.(
            {
              webhookEventType: event.eventType,
              webhookId: event.id,
              webhookCreatedAt: event.created_at,
              ...event.object,
            },
            ctx,
          );
          break;

        case "subscription.past_due":
          await persist(onSubscriptionPastDue(ctx, event, options));
          await options.onSubscriptionPastDue?.(
            {
              webhookEventType: event.eventType,
              webhookId: event.id,
              webhookCreatedAt: event.created_at,
              ...event.object,
            },
            ctx,
          );
          break;

        case "subscription.paused":
          await persist(onSubscriptionPaused(ctx, event, options));
          await options.onRevokeAccess?.(
            {
              reason: "subscription_paused",
              ...event.object,
            },
            ctx,
          );
          await options.onSubscriptionPaused?.(
            {
              webhookEventType: event.eventType,
              webhookId: event.id,
              webhookCreatedAt: event.created_at,
              ...event.object,
            },
            ctx,
          );
          break;
      }

      if (persistenceFailed) {
        return respondWithError(ctx, 500, "Failed to process webhook");
      }

      return ctx.json({ message: "Webhook received" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[creem] Failed to process webhook: ${message}`);
      return respondWithError(ctx, 500, "Failed to process webhook");
    }
  };
};

export const createWebhookEndpoint = (options: CreemOptions) => {
  return createAuthEndpoint(
    "/creem/webhook",
    {
      method: "POST",
      requireRequest: true,
      requireHeaders: true,
      disableBody: true,
    },
    createWebhookHandler(options),
  );
};
