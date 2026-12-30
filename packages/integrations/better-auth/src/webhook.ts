import { createAuthEndpoint } from "better-auth/api";
import { type GenericEndpointContext, logger } from "better-auth";
import type { NormalizedSubscriptionEntity, NormalizedWebhookEvent } from "@creem_io/webhook-types";
import type { Creem } from "creem";
import type { CreemOptions } from "./types.js";
import {
  getAccessSubscription,
  getCurrentSubscription,
  mayGrantAccess,
  mayRevokeAccess,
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

      const event = parseWebhookEvent(buf);

      logger.debug(`[creem] Webhook event received: ${event.eventType} (id: ${event.id})`);

      // A failed database write must not hold back the application's own callbacks. Remember it, and
      // answer 500 once they ran so that CREEM delivers the event again. Scheduled cancellations
      // are the exception: their callbacks wait until the status is stored.
      let persistenceFailed = false;

      // Only set for late events. The stored state and the access callbacks follow the current
      // subscription. The event-specific callbacks always report the event as it was sent. Without
      // an answer from CREEM, only those run, and the rest waits for the next delivery. A checkout
      // looks the state up itself, and only if it has to create the stored subscription.
      let current: NormalizedSubscriptionEntity | undefined;
      let isStateUnknown = false;
      try {
        if (event.eventType !== "checkout.completed") {
          current = await getCurrentSubscription(creem, options, event);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error(`[creem] Could not reach CREEM to check a late webhook: ${message}`);
        isStateUnknown = true;
        persistenceFailed = true;
      }

      const persist = async <T>(write: Promise<T>): Promise<T | undefined> => {
        try {
          return await write;
        } catch (error) {
          // Already logged where it failed.
          if (
            event.eventType === "subscription.scheduled_cancel" ||
            ((event.eventType === "subscription.paid" ||
              event.eventType === "subscription.update") &&
              event.object.status === "scheduled_cancel")
          ) {
            throw error;
          }
          persistenceFailed = true;
          return undefined;
        }
      };

      // Returns whether the stored subscription accepted the event, which it does not when the event
      // is out of date or its state is unknown.
      const persistSubscription = async <E extends SubscriptionWebhookEvent>(
        subscriptionEvent: E,
        write: (
          ctx: GenericEndpointContext,
          event: E,
          options: CreemOptions,
        ) => Promise<false | void>,
      ): Promise<boolean> => {
        if (isStateUnknown) return false;

        const object = current ?? subscriptionEvent.object;
        // The handlers store the status their event stands for. For a late event, the subscription's
        // own status is the right one, unless the event reports an end that still holds. A canceled
        // subscription stays canceled when CREEM reports the end of its last period.
        const { eventType } = subscriptionEvent;
        const isExpiry = eventType === "subscription.expired";
        const isEnd = isExpiry || eventType === "subscription.canceled";
        const useOwnStatus =
          current?.status === "canceled" ||
          ((current || isExpiry) && !(isEnd && mayRevokeAccess(subscriptionEvent, current)));
        const applied = await persist(
          useOwnStatus
            ? onSubscriptionUpdate(
                ctx,
                { ...subscriptionEvent, eventType: "subscription.update", object },
                options,
                { isLate: !!current },
              )
            : write(ctx, { ...subscriptionEvent, object }, options),
        );
        return applied !== false;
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
          await persist(
            onCheckoutCompleted(ctx, event, options, () =>
              getCurrentSubscription(creem, options, event),
            ),
          );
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

        case "subscription.active": {
          const accepted = await persistSubscription(event, onSubscriptionActive);
          if (accepted && mayGrantAccess(event, current)) {
            await options.onGrantAccess?.(
              { ...getAccessSubscription(event, current), reason: "subscription_active" },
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
        }

        case "subscription.trialing": {
          const accepted = await persistSubscription(event, onSubscriptionTrialing);
          await persist(markUserAsHadTrial(ctx, event.object, options));
          if (accepted && mayGrantAccess(event, current)) {
            await options.onGrantAccess?.(
              { ...getAccessSubscription(event, current), reason: "subscription_trialing" },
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
          // This callback announces a state, so it only runs while that state holds.
          if (!(await persistSubscription(event, onSubscriptionScheduledCancel))) break;
          if (current && current.status !== "scheduled_cancel") break;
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

        case "subscription.paid": {
          const accepted = await persistSubscription(event, onSubscriptionPaid);
          if (accepted && mayGrantAccess(event, current)) {
            await options.onGrantAccess?.(
              { ...getAccessSubscription(event, current), reason: "subscription_paid" },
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
        }

        case "subscription.expired":
          await persistSubscription(event, onSubscriptionExpired);
          if (!isStateUnknown && mayRevokeAccess(event, current)) {
            await options.onRevokeAccess?.(
              { ...getAccessSubscription(event, current), reason: "subscription_expired" },
              ctx,
            );
          }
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
          await persistSubscription(event, onSubscriptionUnpaid);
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
          await persistSubscription(event, onSubscriptionPastDue);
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
          await persistSubscription(event, onSubscriptionPaused);
          if (!isStateUnknown && mayRevokeAccess(event, current)) {
            await options.onRevokeAccess?.(
              { ...getAccessSubscription(event, current), reason: "subscription_paused" },
              ctx,
            );
          }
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
