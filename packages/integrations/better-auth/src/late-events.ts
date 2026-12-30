import type { Creem } from "creem";
import { subscriptionEntityToJSON } from "creem/models/components";
import { CreemError, HTTPClientError } from "creem/models/errors";
import type { NormalizedSubscriptionEntity, NormalizedWebhookEvent } from "@creem_io/webhook-types";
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

/** Connection errors, timeouts and server errors. A later attempt can succeed. */
const isTemporary = (error: unknown) =>
  error instanceof HTTPClientError ||
  (error instanceof CreemError && (error.statusCode === 429 || error.statusCode >= 500));

const isInactive = (subscription: NormalizedSubscriptionEntity) =>
  INACTIVE_STATUSES.has(subscription.status);

const hasPeriodEnded = (subscription: NormalizedSubscriptionEntity) =>
  new Date(subscription.current_period_end_date).getTime() <= Date.now();

/**
 * Retries carry the original payload and keep its `created_at`. They can arrive hours later, after
 * events that changed the subscription again. For a late event this returns the subscription as it
 * is now, in the shape of a webhook payload, so that an outdated state is not brought back.
 *
 * Returns `undefined` when the event is recent, has no subscription, or CREEM refuses the lookup,
 * for example because the API key may not read subscriptions. Throws when CREEM cannot be reached:
 * the delivery then fails and is repeated.
 */
export async function getCurrentSubscription(
  creem: Creem,
  options: CreemOptions,
  event: NormalizedWebhookEvent,
): Promise<NormalizedSubscriptionEntity | undefined> {
  if (!options.apiKey || Date.now() - event.created_at < LATE_AFTER_MS) return undefined;

  const subscriptionId =
    event.eventType === "checkout.completed"
      ? event.object.subscription?.id
      : event.eventType.startsWith("subscription.")
        ? event.object.id
        : undefined;
  if (!subscriptionId) return undefined;

  try {
    const current = await creem.subscriptions.get(
      { subscriptionId },
      { timeoutMs: LOOKUP_TIMEOUT_MS, retries: { strategy: "none" } },
    );
    if (typeof current.product === "string" || typeof current.customer === "string") {
      throw new Error("The product or customer is not expanded");
    }
    return JSON.parse(subscriptionEntityToJSON(current)) as NormalizedSubscriptionEntity;
  } catch (error) {
    if (isTemporary(error)) throw error;

    const message = error instanceof Error ? error.message : String(error);
    logger.error(
      `[creem] Could not check the current state of subscription ${subscriptionId}. The late webhook is processed as delivered: ${message}`,
    );
    return undefined;
  }
}

/** Whether a granting event may still give access. `current` is only known for late events. */
export function mayGrantAccess(
  event: SubscriptionWebhookEvent,
  current: NormalizedSubscriptionEntity | undefined,
): boolean {
  return !isInactive(current ?? event.object) && !(current && hasPeriodEnded(current));
}

/** Whether a revoking event may still take access away. */
export function mayRevokeAccess(
  event: SubscriptionWebhookEvent,
  current: NormalizedSubscriptionEntity | undefined,
): boolean {
  if (event.eventType === "subscription.expired") {
    // Sent when a billing period ends without a renewal. The renewal may have followed since.
    const subscription = current ?? event.object;
    return isInactive(subscription) || hasPeriodEnded(subscription);
  }
  return !current || isInactive(current);
}
