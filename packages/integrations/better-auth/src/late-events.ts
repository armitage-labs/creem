import type { Creem } from "creem";
import type { NormalizedWebhookEvent } from "@creem_io/webhook-types";
import { logger } from "better-auth";
import type { CreemOptions } from "./types.js";

export type SubscriptionWebhookEvent = Extract<
  NormalizedWebhookEvent,
  { eventType: `subscription.${string}` }
>;

/** CREEM's first retry comes 30 seconds after the event. The margin allows for clock differences. */
const LATE_AFTER_MS = 10_000;

/** CREEM waits 15 seconds for the webhook response, so the lookup must leave time for the rest. */
const LOOKUP_TIMEOUT_MS = 5_000;

const INACTIVE_STATUSES = new Set<string>(["canceled", "expired", "paused"]);

export const isInactive = (event: SubscriptionWebhookEvent) =>
  INACTIVE_STATUSES.has(event.object.status);

export type RefreshedEvent = {
  event: NormalizedWebhookEvent;
  /** Whether the event was late and now carries the subscription's current status and period. */
  refreshed: boolean;
  /** The subscription's current product, when the event was refreshed. */
  currentProductId?: string;
};

/**
 * Retries carry the original payload and keep its `created_at`. They can arrive hours later, after
 * events that changed the subscription again. A late event therefore gets the subscription's
 * current status and period from CREEM, so that it cannot bring back an outdated state.
 *
 * If the lookup fails, the event is processed as delivered.
 */
export async function refreshLateEvent(
  creem: Creem,
  options: CreemOptions,
  event: NormalizedWebhookEvent,
): Promise<RefreshedEvent> {
  const subscription =
    event.eventType === "checkout.completed"
      ? event.object.subscription
      : event.object.object === "subscription"
        ? event.object
        : undefined;

  if (!subscription?.id || !options.apiKey || Date.now() - event.created_at < LATE_AFTER_MS) {
    return { event, refreshed: false };
  }

  try {
    const current = await creem.subscriptions.get(
      { subscriptionId: subscription.id },
      { timeoutMs: LOOKUP_TIMEOUT_MS, retries: { strategy: "none" } },
    );
    // Webhook payloads are JSON: their dates are ISO strings, although the types say `Date`.
    const toPayloadDate = (date: Date | undefined, delivered: Date) =>
      date ? (date.toISOString() as unknown as Date) : delivered;
    const refreshedSubscription = {
      ...subscription,
      status: current.status as typeof subscription.status,
      current_period_start_date: toPayloadDate(
        current.currentPeriodStartDate,
        subscription.current_period_start_date,
      ),
      current_period_end_date: toPayloadDate(
        current.currentPeriodEndDate,
        subscription.current_period_end_date,
      ),
    };
    const object =
      event.eventType === "checkout.completed"
        ? { ...event.object, subscription: refreshedSubscription }
        : refreshedSubscription;

    return {
      event: { ...event, object } as NormalizedWebhookEvent,
      refreshed: true,
      currentProductId: typeof current.product === "string" ? current.product : current.product.id,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn(
      `[creem] Could not check the current state of subscription ${subscription.id} for a late webhook: ${message}`,
    );
    return { event, refreshed: false };
  }
}

/** Whether the subscription has moved on, so that acting on this event would be wrong. */
export function isSuperseded(event: SubscriptionWebhookEvent, refreshed: boolean): boolean {
  switch (event.eventType) {
    case "subscription.expired":
      // Sent when a billing period ends without a renewal. A renewal can still follow.
      return (
        !isInactive(event) && new Date(event.object.current_period_end_date).getTime() > Date.now()
      );
    case "subscription.active":
    case "subscription.trialing":
      return refreshed && isInactive(event);
    case "subscription.paused":
      return refreshed && !isInactive(event);
    case "subscription.scheduled_cancel":
    case "subscription.past_due":
    case "subscription.unpaid":
      return refreshed && event.eventType !== `subscription.${event.object.status}`;
    default:
      return false;
  }
}
