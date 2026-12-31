import type { Creem } from "creem";
import { subscriptionEntityToJSON } from "creem/models/components";
import { CreemError } from "creem/models/errors";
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
const PAID_UP_STATUSES = new Set<string>(["active", "trialing", "scheduled_cancel"]);

/**
 * Whether a later lookup can succeed. The SDK throws a `CreemError` once it has a complete answer.
 * Anything else is a connection that failed or timed out, or an answer that was cut off.
 */
const isTemporary = (error: unknown) =>
  !(error instanceof CreemError) ||
  error.statusCode === 408 ||
  error.statusCode === 429 ||
  error.statusCode >= 500;

const hasPeriodEnded = (subscription: NormalizedSubscriptionEntity) =>
  new Date(subscription.current_period_end_date).getTime() <= Date.now();

/**
 * Whether the running period is paid. The status alone does not tell: it can stay `active` when a
 * period ends without a renewal. Nor does the period: it also moves on when a renewal is declined.
 */
export const isPaidUp = (subscription: NormalizedSubscriptionEntity) =>
  PAID_UP_STATUSES.has(subscription.status) && !hasPeriodEnded(subscription);

/** Whether handling a late event depends on the subscription's current state. */
function dependsOnCurrentState(event: NormalizedWebhookEvent, options: CreemOptions): boolean {
  const persists = options.persistSubscriptions !== false;
  switch (event.eventType) {
    case "checkout.completed":
      return persists && !!event.object.subscription;
    case "subscription.active":
    case "subscription.trialing":
    case "subscription.paid":
      return persists || !!options.onGrantAccess;
    case "subscription.expired":
    case "subscription.paused":
      return persists || !!options.onRevokeAccess;
    case "subscription.scheduled_cancel":
      return persists || !!options.onSubscriptionScheduledCancel;
    case "subscription.update":
    case "subscription.past_due":
    case "subscription.unpaid":
      return persists;
    default:
      // Refunds and disputes have no such state. A cancellation is final, so the event already
      // carries the last one.
      return false;
  }
}

/**
 * Retries carry the original payload and keep its `created_at`. They can arrive hours later, after
 * events that changed the subscription again. For a late event this returns the subscription as it
 * is now, in the shape of a webhook payload, so that an outdated state is not brought back.
 *
 * Returns `undefined` when the state is not needed or CREEM refuses the lookup, for example because
 * the API key may not read subscriptions. Throws when CREEM cannot be reached.
 */
export async function getCurrentSubscription(
  creem: Creem,
  options: CreemOptions,
  event: NormalizedWebhookEvent,
): Promise<NormalizedSubscriptionEntity | undefined> {
  if (!options.apiKey || Date.now() - event.created_at < LATE_AFTER_MS) return undefined;

  if (!dependsOnCurrentState(event, options)) return undefined;

  const subscriptionId =
    event.eventType === "checkout.completed" ? event.object.subscription!.id : event.object.id;

  const processAsDelivered = (reason: string) => {
    logger.error(
      `[creem] Could not check the current state of subscription ${subscriptionId}. The late webhook is processed as delivered: ${reason}`,
    );
    return undefined;
  };

  try {
    const current = await creem.subscriptions.get(
      { subscriptionId },
      { timeoutMs: LOOKUP_TIMEOUT_MS, retries: { strategy: "none" } },
    );
    if (typeof current.product === "string" || typeof current.customer === "string") {
      return processAsDelivered("The product or customer is not expanded");
    }
    return JSON.parse(subscriptionEntityToJSON(current)) as NormalizedSubscriptionEntity;
  } catch (error) {
    if (isTemporary(error)) throw error;
    return processAsDelivered(error instanceof Error ? error.message : String(error));
  }
}

/**
 * The subscription that the access callbacks receive: its current state, but with the transaction
 * the event is about. A newer payment has an event of its own.
 */
export function getAccessSubscription(
  event: SubscriptionWebhookEvent,
  current: NormalizedSubscriptionEntity | undefined,
): NormalizedSubscriptionEntity {
  if (!current) return event.object;
  const { last_transaction, last_transaction_id, last_transaction_date } = event.object;
  return { ...current, last_transaction, last_transaction_id, last_transaction_date };
}

/** Whether a granting event may still give access. `current` is only known for late events. */
export function mayGrantAccess(
  event: SubscriptionWebhookEvent,
  current: NormalizedSubscriptionEntity | undefined,
): boolean {
  return (
    !INACTIVE_STATUSES.has((current ?? event.object).status) &&
    !(current && hasPeriodEnded(current))
  );
}

/** Whether a revoking event may still take access away. */
export function mayRevokeAccess(
  event: SubscriptionWebhookEvent,
  current: NormalizedSubscriptionEntity | undefined,
): boolean {
  // Sent when a period ends without a renewal. The renewal may have followed since.
  if (event.eventType === "subscription.expired") return !isPaidUp(current ?? event.object);
  return !current || INACTIVE_STATUSES.has(current.status);
}
