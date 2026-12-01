/**
 * Webhook event parsers extracted from the Creem client.
 * Depend only on the Creem SDK types — no Convex runtime needed.
 */
import type {
  CheckoutEntity,
  CustomerEntity,
  ProductEntity,
  RefundEntity,
  SubscriptionEntity,
  WebhookEventEntity,
} from "creem/models/components";
import {
  subscriptionEntityFromJSON,
  checkoutEntityFromJSON,
  productEntityFromJSON,
  refundEntityFromJSON,
  WebhookEventEntity$inboundSchema,
  WebhookEventType,
} from "creem/models/components";
import { parseWebhookEventEntity } from "creem/webhooks";
import { SDKValidationError } from "creem/models/errors";

/**
 * A webhook event the route hands to an event handler: every known event type.
 * An event type the SDK doesn't know (`eventType: "UNKNOWN"`) is acknowledged
 * by the route and never reaches a handler.
 */
export type CreemWebhookEvent = Exclude<
  WebhookEventEntity,
  { eventType: "UNKNOWN" }
>;

type WebhookLikeEvent = {
  eventType?: unknown;
  object?: unknown;
};

// Where an event's object can hold an expanded product: a subscription event's
// object, a checkout (and its subscription), and a refund's or dispute's
// checkout and subscription.
const EXPANDED_PRODUCT_PATHS = [
  ["product"],
  ["subscription", "product"],
  ["checkout", "product"],
  ["checkout", "subscription", "product"],
] as const;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/**
 * Gives each expanded product of a webhook event the `external_id` and
 * `metadata` keys, as `null`, where it has neither. creem 2.1's types require
 * both, and Creem resends an event with the body it recorded, which can
 * predate them: without this, a resent event that passed its signature check
 * would fail the parse and never be mirrored. Mutates the parsed event and
 * reports whether it changed anything.
 */
export const fillProductDefaults = (event: unknown): boolean => {
  const object = asRecord(asRecord(event)?.object);
  let changed = false;
  for (const path of EXPANDED_PRODUCT_PATHS) {
    let node: Record<string, unknown> | null = object;
    for (const key of path) node = asRecord(node?.[key]);
    if (!node) continue;
    for (const key of ["external_id", "metadata"]) {
      if (!Object.hasOwn(node, key)) {
        node[key] = null;
        changed = true;
      }
    }
  }
  return changed;
};

const KNOWN_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.values(WebhookEventType),
);

/**
 * Parses a webhook body with the SDK's own rules: an event type the SDK
 * doesn't know comes back as the unknown variant, a malformed payload throws.
 *
 * An event whose expanded products predate `external_id` and `metadata` gets
 * both as `null` first. That event is validated as parsed, with the SDK's
 * schema, rather than written back to JSON, so every value stays as sent.
 */
export const parseGeneratedWebhookEvent = (
  body: string,
): WebhookEventEntity => {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    // The SDK reports the malformed body.
    return parseWebhookEventEntity(body);
  }
  if (!fillProductDefaults(raw)) return parseWebhookEventEntity(body);
  const result = WebhookEventEntity$inboundSchema.safeParse(raw);
  if (!result.success) {
    throw new SDKValidationError("Invalid webhook payload", result.error, body);
  }
  const event = result.data;
  // As the SDK does: the open union falls back to the unknown variant, which
  // is a newer event only when it names an event type this version lacks.
  if (event.eventType === "UNKNOWN") {
    const eventType = asRecord(raw)?.eventType;
    if (typeof eventType !== "string" || eventType === "") {
      throw new SDKValidationError(
        "Invalid webhook payload",
        "it is not an object with an eventType",
        body,
      );
    }
    if (KNOWN_EVENT_TYPES.has(eventType)) {
      throw new SDKValidationError(
        `Invalid "${eventType}" webhook payload`,
        "the payload doesn't match the schema of its event type",
        body,
      );
    }
  }
  return event;
};

const asWebhookLikeEvent = (event: unknown): WebhookLikeEvent =>
  event && typeof event === "object" ? (event as WebhookLikeEvent) : {};

export const getEventType = (event: unknown): string => {
  const eventType = asWebhookLikeEvent(event).eventType;
  return typeof eventType === "string" ? eventType : "";
};

export const getEventData = (event: unknown): unknown =>
  asWebhookLikeEvent(event).object;

/**
 * Extract customer ID from a CustomerEntity | string union.
 */
export const getCustomerId = (
  customer: CustomerEntity | string | undefined | null,
): string | null => {
  if (!customer) return null;
  if (typeof customer === "string") return customer;
  return customer.id ?? null;
};

/**
 * Extract billing entity ID from webhook metadata.
 *
 * Prefers convexBillingEntityId, falls back to convexUserId.
 */
export const getConvexEntityId = (metadata: unknown): string | null => {
  if (!metadata || typeof metadata !== "object") return null;
  const meta = metadata as Record<string, unknown>;
  // Prefer billingEntityId (org billing), fall back to userId (personal billing)
  if (typeof meta.convexBillingEntityId === "string")
    return meta.convexBillingEntityId;
  if (typeof meta.convexUserId === "string") return meta.convexUserId;
  return null;
};

/**
 * What a failed parse logs: the SDK's message without the payload it carries
 * (`rawValue` holds the customer's email, name and country).
 */
const describeParseFailure = (error: unknown): string =>
  error instanceof SDKValidationError
    ? String(error.rawMessage)
    : error instanceof Error
      ? error.name
      : "unknown error";

/**
 * Parse a raw webhook subscription object into a typed SubscriptionEntity
 * using the SDK's generated parser.
 */
export const parseSubscription = (
  obj: Record<string, unknown>,
): SubscriptionEntity | null => {
  try {
    const result = subscriptionEntityFromJSON(JSON.stringify(obj));
    if (result.ok) {
      return result.value;
    }
    console.warn(
      "SDK subscription parsing failed:",
      describeParseFailure(result.error),
    );
  } catch (e) {
    console.warn("SDK subscription parsing threw:", describeParseFailure(e));
  }
  return null;
};

/**
 * Parse a raw webhook checkout object into a typed CheckoutEntity
 * using the SDK's generated parser.
 */
export const parseCheckout = (
  obj: Record<string, unknown>,
): CheckoutEntity | null => {
  try {
    const result = checkoutEntityFromJSON(JSON.stringify(obj));
    if (result.ok) {
      return result.value;
    }
    console.warn(
      "SDK checkout parsing failed:",
      describeParseFailure(result.error),
    );
  } catch (e) {
    console.warn("SDK checkout parsing threw:", describeParseFailure(e));
  }
  return null;
};

/**
 * Parse a raw webhook product object into a typed ProductEntity
 * using the SDK's generated parser.
 */
export const parseProduct = (
  obj: Record<string, unknown>,
): ProductEntity | null => {
  try {
    const result = productEntityFromJSON(JSON.stringify(obj));
    if (result.ok) {
      return result.value;
    }
    console.warn(
      "SDK product parsing failed:",
      describeParseFailure(result.error),
    );
  } catch (e) {
    console.warn("SDK product parsing threw:", describeParseFailure(e));
  }
  return null;
};

/**
 * Parse a raw webhook refund object into a typed RefundEntity
 * using the SDK's generated parser.
 */
export const parseRefund = (
  obj: Record<string, unknown>,
): RefundEntity | null => {
  try {
    const result = refundEntityFromJSON(JSON.stringify(obj));
    if (result.ok) {
      return result.value;
    }
    console.warn(
      "SDK refund parsing failed:",
      describeParseFailure(result.error),
    );
  } catch (e) {
    console.warn("SDK refund parsing threw:", describeParseFailure(e));
  }
  return null;
};
