import { type NextRequest, NextResponse } from "next/server";
import type { NormalizedWebhookEvent } from "@creem_io/webhook-types";
import type { WebhookOptions } from "../types";
import { generateSignature, parseWebhookEvent } from "./utils";

// Typed as a record so that a new event type in webhook-types fails the type check here.
const handledEvents: Record<NormalizedWebhookEvent["eventType"], true> = {
  "checkout.completed": true,
  "refund.created": true,
  "dispute.created": true,
  "subscription.active": true,
  "subscription.trialing": true,
  "subscription.canceled": true,
  "subscription.paid": true,
  "subscription.expired": true,
  "subscription.unpaid": true,
  "subscription.update": true,
  "subscription.past_due": true,
  "subscription.paused": true,
  "subscription.scheduled_cancel": true,
};
const handledEventTypes = new Set(Object.keys(handledEvents));

/**
 * Creates a webhook handler for Creem webhooks
 *
 * @param options - Webhook configuration options
 * @returns An async function that handles incoming webhook requests
 *
 * @example
 * ```typescript
 * import { Webhooks } from "@creem/nextjs/server";
 *
 * export const POST = Webhooks({
 *   webhookSecret: process.env.CREEM_WEBHOOK_SECRET!,
 *   onCheckoutCompleted: async ({ product, customer }) => {
 *     console.log(`${customer?.email} purchased ${product.name}`);
 *   },
 *   onGrantAccess: async ({ reason, customer, metadata }) => {
 *     // Grant access to your application
 *   },
 *   onRevokeAccess: async ({ reason, customer, metadata }) => {
 *     // Revoke access from your application
 *   },
 * });
 * ```
 */
export const Webhook = (options: WebhookOptions) => {
  return async (request: NextRequest) => {
    try {
      // Read the raw request body
      const body = await request.text();

      // Get the signature from headers
      const signature = request.headers.get("creem-signature");

      // Verify the webhook signature
      const computedSignature = await generateSignature(body, options.webhookSecret);
      if (!signature || computedSignature !== signature) {
        console.error("Creem webhook: Invalid signature");
        return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
      }

      // An endpoint without an event filter receives every CREEM event. Acknowledge the ones this
      // adapter does not handle: an error status would trigger retries and report the endpoint as down.
      const rawEvent: unknown = JSON.parse(body);
      const eventType =
        rawEvent !== null && typeof rawEvent === "object" && !Array.isArray(rawEvent)
          ? (rawEvent as { eventType?: unknown }).eventType
          : undefined;
      if (typeof eventType === "string") {
        if (eventType.length === 0) {
          throw new Error("Invalid webhook event");
        }
        if (!handledEventTypes.has(eventType)) {
          console.log("Creem webhook: Ignoring unhandled event type:", eventType);
          return NextResponse.json({ message: "Webhook received" });
        }
      }

      // Parse the webhook event
      const event = parseWebhookEvent(body);

      // Handle the webhook event based on its type
      switch (event.eventType) {
        case "checkout.completed":
          console.log("Checkout completed", event);
          await options.onCheckoutCompleted?.({
            webhookEventType: event.eventType,
            webhookId: event.id,
            webhookCreatedAt: event.created_at,
            ...event.object,
          });
          break;

        case "refund.created":
          console.log("Refund created");
          await options.onRefundCreated?.({
            webhookEventType: event.eventType,
            webhookId: event.id,
            webhookCreatedAt: event.created_at,
            ...event.object,
          });
          break;

        case "dispute.created":
          console.log("Dispute created");
          await options.onDisputeCreated?.({
            webhookEventType: event.eventType,
            webhookId: event.id,
            webhookCreatedAt: event.created_at,
            ...event.object,
          });
          break;

        case "subscription.active":
          console.log("Subscription active");
          await options.onGrantAccess?.({
            reason: "subscription_active",
            ...event.object,
          });
          await options.onSubscriptionActive?.({
            webhookEventType: event.eventType,
            webhookId: event.id,
            webhookCreatedAt: event.created_at,
            ...event.object,
          });
          break;

        case "subscription.trialing":
          console.log("Subscription trialing");
          await options.onGrantAccess?.({
            reason: "subscription_trialing",
            ...event.object,
          });
          await options.onSubscriptionTrialing?.({
            webhookEventType: event.eventType,
            webhookId: event.id,
            webhookCreatedAt: event.created_at,
            ...event.object,
          });
          break;

        case "subscription.canceled":
          console.log("Subscription canceled");
          await options.onRevokeAccess?.({
            reason: "subscription_canceled",
            ...event.object,
          });
          await options.onSubscriptionCanceled?.({
            webhookEventType: event.eventType,
            webhookId: event.id,
            webhookCreatedAt: event.created_at,
            ...event.object,
          });
          break;

        case "subscription.paid":
          console.log("Subscription paid");
          await options.onGrantAccess?.({
            reason: "subscription_paid",
            ...event.object,
          });
          await options.onSubscriptionPaid?.({
            webhookEventType: event.eventType,
            webhookId: event.id,
            webhookCreatedAt: event.created_at,
            ...event.object,
          });
          break;

        case "subscription.expired":
          console.log("Subscription expired");
          await options.onRevokeAccess?.({
            reason: "subscription_expired",
            ...event.object,
          });
          await options.onSubscriptionExpired?.({
            webhookEventType: event.eventType,
            webhookId: event.id,
            webhookCreatedAt: event.created_at,
            ...event.object,
          });
          break;

        case "subscription.unpaid":
          console.log("Subscription unpaid");
          await options.onSubscriptionUnpaid?.({
            webhookEventType: event.eventType,
            webhookId: event.id,
            webhookCreatedAt: event.created_at,
            ...event.object,
          });
          break;

        case "subscription.update":
          console.log("Subscription update");
          await options.onSubscriptionUpdate?.({
            webhookEventType: event.eventType,
            webhookId: event.id,
            webhookCreatedAt: event.created_at,
            ...event.object,
          });
          break;

        case "subscription.past_due":
          console.log("Subscription past due");
          await options.onSubscriptionPastDue?.({
            webhookEventType: event.eventType,
            webhookId: event.id,
            webhookCreatedAt: event.created_at,
            ...event.object,
          });
          break;

        case "subscription.paused":
          console.log("Subscription paused");
          await options.onRevokeAccess?.({
            reason: "subscription_paused",
            ...event.object,
          });
          await options.onSubscriptionPaused?.({
            webhookEventType: event.eventType,
            webhookId: event.id,
            webhookCreatedAt: event.created_at,
            ...event.object,
          });
          break;

        case "subscription.scheduled_cancel":
          console.log("Subscription scheduled to cancel");
          // The subscription is set to cancel at period end but remains active
          // until then, so access is not changed here. Access ends when
          // subscription.canceled or subscription.expired fires.
          await options.onSubscriptionScheduledCancel?.({
            webhookEventType: event.eventType,
            webhookId: event.id,
            webhookCreatedAt: event.created_at,
            ...event.object,
          });
          break;
      }

      return NextResponse.json({ message: "Webhook received" });
    } catch (error) {
      console.error("Creem webhook error:", error);
      return NextResponse.json({ error: "Failed to process webhook" }, { status: 500 });
    }
  };
};
