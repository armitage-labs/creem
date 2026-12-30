import { createAuthEndpoint } from "better-auth/api";
import { type GenericEndpointContext, logger } from "better-auth";
import type { NormalizedWebhookEvent } from "@creem_io/webhook-types";
import type { Creem } from "creem";
import type { CreemOptions } from "./types.js";
import {
  isInactive,
  isSuperseded,
  refreshLateEvent,
  type SubscriptionWebhookEvent,
} from "./late-events.js";
import { generateSignature, parseWebhookEvent } from "./utils.js";
import {
  markUserAsHadTrial,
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

const createWebhookHandler = (creem: Creem, options: CreemOptions) => {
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
      // plugin does not handle: an error status would report the endpoint as down.
      const eventType: unknown = JSON.parse(buf)?.eventType;
      if (typeof eventType === "string" && !handledEventTypes.has(eventType)) {
        logger.debug(`[creem] Ignoring webhook event type: ${eventType}`);
        return ctx.json({ message: "Webhook received" });
      }

      const { event, refreshed, currentProductId } = await refreshLateEvent(
        creem,
        options,
        parseWebhookEvent(buf),
      );

      logger.debug(`[creem] Webhook event received: ${event.eventType} (id: ${event.id})`);

      // A failed database write must not hold back the application's own callbacks. Remember it, and
      // answer 500 once they ran so that CREEM delivers the event again. Scheduled cancellations
      // are the exception: their callbacks wait until the status is stored.
      let persistenceFailed = false;
      const persist = async <T>(write: Promise<T>): Promise<T | undefined> => {
        try {
          return await write;
        } catch (error) {
          // Already logged where it failed.
          if ("status" in event.object && event.object.status === "scheduled_cancel") throw error;
          persistenceFailed = true;
          return undefined;
        }
      };

      // Returns whether the event still applies. If not, its callbacks must not run.
      const persistSubscription = async <E extends SubscriptionWebhookEvent>(
        subscriptionEvent: E,
        write: (
          ctx: GenericEndpointContext,
          event: E,
          options: CreemOptions,
        ) => Promise<false | void>,
      ): Promise<boolean> => {
        const superseded = isSuperseded(subscriptionEvent, refreshed);
        // The handlers store the status their event stands for. After a refresh, the current status
        // is the right one. `expired` and `canceled` are final for the period they report.
        const { eventType } = subscriptionEvent;
        const storeCurrentStatus =
          superseded ||
          (refreshed &&
            eventType !== "subscription.expired" &&
            eventType !== "subscription.canceled");
        const { object } = subscriptionEvent;
        const current = {
          ...object,
          product: { ...object.product, id: currentProductId ?? object.product.id },
        };
        const applied = await persist(
          storeCurrentStatus
            ? onSubscriptionUpdate(
                ctx,
                { ...subscriptionEvent, eventType: "subscription.update", object: current },
                options,
              )
            : write(ctx, subscriptionEvent, options),
        );
        return !superseded && applied !== false;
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
          if (!(await persistSubscription(event, onSubscriptionActive))) break;
          await options.onGrantAccess?.(
            {
              reason: "subscription_active",
              ...event.object,
            },
            ctx,
          );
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

        case "subscription.trialing": {
          const applies = await persistSubscription(event, onSubscriptionTrialing);
          // Trial abuse prevention: a used trial counts even when the event is out of date.
          await persist(markUserAsHadTrial(ctx, event.object, options));
          if (!applies) break;
          await options.onGrantAccess?.(
            {
              reason: "subscription_trialing",
              ...event.object,
            },
            ctx,
          );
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
        }

        case "subscription.canceled":
          await persistSubscription(event, onSubscriptionCanceled);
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
          if (!(await persistSubscription(event, onSubscriptionScheduledCancel))) break;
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
          // The payment always counts, but it gives no access once the subscription is over.
          if ((await persistSubscription(event, onSubscriptionPaid)) && !isInactive(event)) {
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
          if (!(await persistSubscription(event, onSubscriptionExpired))) break;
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
          if (!(await persistSubscription(event, onSubscriptionUnpaid))) break;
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
          await persistSubscription(event, onSubscriptionUpdate);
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
          if (!(await persistSubscription(event, onSubscriptionPastDue))) break;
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
          if (!(await persistSubscription(event, onSubscriptionPaused))) break;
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

export const createWebhookEndpoint = (creem: Creem, options: CreemOptions) => {
  return createAuthEndpoint(
    "/creem/webhook",
    {
      method: "POST",
      requireRequest: true,
      requireHeaders: true,
      disableBody: true,
    },
    createWebhookHandler(creem, options),
  );
};
