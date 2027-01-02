import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Webhook } from "./webhook";

const webhookSecret = "test_webhook_secret";

function subscriptionEvent(status: string, periodEnd = "2099-09-30T12:00:00.000Z") {
  return {
    id: "evt_subscription_123",
    eventType: `subscription.${status}`,
    created_at: 1788940800000,
    object: {
      id: "sub_123",
      object: "subscription",
      status,
      current_period_end_date: periodEnd,
      customer: { id: "cust_123", object: "customer", email: "customer@example.com" },
      product: { id: "prod_123", object: "product", name: "Pro" },
      metadata: { referenceId: "user_123" },
    },
  };
}

function signedRawRequest(body: string, secret = webhookSecret) {
  return new NextRequest("https://example.com/api/webhooks/creem", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "creem-signature": createHmac("sha256", secret).update(body).digest("hex"),
    },
  });
}

function signedRequest(event: ReturnType<typeof subscriptionEvent>, secret = webhookSecret) {
  return signedRawRequest(JSON.stringify(event), secret);
}

describe("Webhook access callbacks", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["2000-09-30T12:00:00.000Z", "2099-09-30T12:00:00.000Z"])(
    "awaits revocation before the canceled callback regardless of period end (%s)",
    async (periodEnd) => {
      const event = subscriptionEvent("canceled", periodEnd);
      const calls: string[] = [];
      const onRevokeAccess = vi.fn(async () => {
        calls.push("revoke started");
        await Promise.resolve();
        calls.push("revoke finished");
      });
      const onSubscriptionCanceled = vi.fn(() => {
        calls.push("canceled");
      });
      const onGrantAccess = vi.fn();

      const response = await Webhook({
        webhookSecret,
        onRevokeAccess,
        onSubscriptionCanceled,
        onGrantAccess,
      })(signedRequest(event));

      expect(response.status).toBe(200);
      expect(onRevokeAccess).toHaveBeenCalledExactlyOnceWith({
        reason: "subscription_canceled",
        ...event.object,
      });
      expect(onSubscriptionCanceled).toHaveBeenCalledExactlyOnceWith({
        webhookEventType: event.eventType,
        webhookId: event.id,
        webhookCreatedAt: event.created_at,
        ...event.object,
      });
      expect(calls).toEqual(["revoke started", "revoke finished", "canceled"]);
      expect(onGrantAccess).not.toHaveBeenCalled();
    },
  );

  it("acknowledges scheduled cancellation without changing access", async () => {
    const event = subscriptionEvent("scheduled_cancel");
    const onSubscriptionScheduledCancel = vi.fn();
    const onSubscriptionCanceled = vi.fn();
    const onRevokeAccess = vi.fn();
    const onGrantAccess = vi.fn();

    const response = await Webhook({
      webhookSecret,
      onSubscriptionScheduledCancel,
      onSubscriptionCanceled,
      onRevokeAccess,
      onGrantAccess,
    })(signedRequest(event));

    expect(response.status).toBe(200);
    expect(onSubscriptionScheduledCancel).toHaveBeenCalledExactlyOnceWith({
      webhookEventType: event.eventType,
      webhookId: event.id,
      webhookCreatedAt: event.created_at,
      ...event.object,
    });
    expect(onSubscriptionCanceled).not.toHaveBeenCalled();
    expect(onRevokeAccess).not.toHaveBeenCalled();
    expect(onGrantAccess).not.toHaveBeenCalled();
  });

  it.each(["revoke only", "canceled only", "neither"])(
    "keeps cancellation callbacks optional (%s)",
    async (configuration) => {
      const callback = vi.fn();
      const response = await Webhook({
        webhookSecret,
        onRevokeAccess: configuration === "revoke only" ? callback : undefined,
        onSubscriptionCanceled: configuration === "canceled only" ? callback : undefined,
      })(signedRequest(subscriptionEvent("canceled")));

      expect(response.status).toBe(200);
      expect(callback).toHaveBeenCalledTimes(configuration === "neither" ? 0 : 1);
    },
  );

  it.each(["paused", "expired"])("continues revoking access for %s", async (status) => {
    const event = subscriptionEvent(status);
    const onRevokeAccess = vi.fn();
    const response = await Webhook({ webhookSecret, onRevokeAccess })(signedRequest(event));

    expect(response.status).toBe(200);
    expect(onRevokeAccess).toHaveBeenCalledExactlyOnceWith({
      reason: `subscription_${status}`,
      ...event.object,
    });
  });

  it("returns an error for retry when revocation fails, then processes redelivery", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const event = subscriptionEvent("canceled");
    const onRevokeAccess = vi.fn().mockRejectedValueOnce(new Error("Database unavailable"));
    const onSubscriptionCanceled = vi.fn();
    const handler = Webhook({ webhookSecret, onRevokeAccess, onSubscriptionCanceled });

    const failedResponse = await handler(signedRequest(event));

    expect(failedResponse.status).toBe(500);
    expect(onSubscriptionCanceled).not.toHaveBeenCalled();

    const retryResponse = await handler(signedRequest(event));

    expect(retryResponse.status).toBe(200);
    expect(onRevokeAccess).toHaveBeenCalledTimes(2);
    expect(onSubscriptionCanceled).toHaveBeenCalledTimes(1);
  });

  it("does not revoke access for a cancellation with an invalid signature", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onRevokeAccess = vi.fn();
    const onSubscriptionCanceled = vi.fn();
    const response = await Webhook({
      webhookSecret,
      onRevokeAccess,
      onSubscriptionCanceled,
    })(signedRequest(subscriptionEvent("canceled"), "incorrect_secret"));

    expect(response.status).toBe(400);
    expect(onRevokeAccess).not.toHaveBeenCalled();
    expect(onSubscriptionCanceled).not.toHaveBeenCalled();
  });
});

function createAllCallbacks() {
  return {
    onCheckoutCompleted: vi.fn(),
    onRefundCreated: vi.fn(),
    onDisputeCreated: vi.fn(),
    onSubscriptionActive: vi.fn(),
    onSubscriptionTrialing: vi.fn(),
    onSubscriptionCanceled: vi.fn(),
    onSubscriptionPaid: vi.fn(),
    onSubscriptionExpired: vi.fn(),
    onSubscriptionUnpaid: vi.fn(),
    onSubscriptionUpdate: vi.fn(),
    onSubscriptionPastDue: vi.fn(),
    onSubscriptionPaused: vi.fn(),
    onSubscriptionScheduledCancel: vi.fn(),
    onGrantAccess: vi.fn(),
    onRevokeAccess: vi.fn(),
  };
}

describe("Webhook unhandled and malformed events", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["credits.granted", "customer_credits_grant"],
    ["credits.consumed", "customer_credits_consumption"],
    ["customer_credits.exhausted", "customer_credits_exhaustion"],
    ["credits.auto_recharged", "customer_credits_auto_recharge"],
    ["marketplace.grant.requested", undefined],
  ])(
    "acknowledges unhandled event %s (object kind: %s) with 200",
    async (eventType, objectKind) => {
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const callbacks = createAllCallbacks();
      const body = JSON.stringify({
        id: "evt_unhandled_123",
        eventType,
        created_at: 1789430400123,
        object: objectKind
          ? {
              id: "obj_123",
              object: objectKind,
              customer_id: "cust_123",
            }
          : {
              storeId: "store_123",
              grantId: "grant_123",
              action: "provision",
            },
      });

      const response = await Webhook({ webhookSecret, ...callbacks })(signedRawRequest(body));

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ message: "Webhook received" });
      for (const callback of Object.values(callbacks)) {
        expect(callback).not.toHaveBeenCalled();
      }
      expect(errorSpy).not.toHaveBeenCalled();
      expect(logSpy).toHaveBeenCalledWith(
        "Creem webhook: Ignoring unhandled event type:",
        eventType,
      );
    },
  );

  it.each([
    ["customer.updated", "customer"],
    ["subscription.cancelled", "subscription"],
  ])(
    "acknowledges unhandled event %s with known entity kind %s with 200",
    async (eventType, objectKind) => {
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const callbacks = createAllCallbacks();
      const body = JSON.stringify({
        id: "evt_unhandled_known_123",
        eventType,
        created_at: 1789430400123,
        object: {
          id: "obj_123",
          object: objectKind,
        },
      });

      const response = await Webhook({ webhookSecret, ...callbacks })(signedRawRequest(body));

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ message: "Webhook received" });
      for (const callback of Object.values(callbacks)) {
        expect(callback).not.toHaveBeenCalled();
      }
      expect(errorSpy).not.toHaveBeenCalled();
      expect(logSpy).toHaveBeenCalledWith(
        "Creem webhook: Ignoring unhandled event type:",
        eventType,
      );
    },
  );

  it.each(["toString", "constructor", "__proto__"])(
    "acknowledges prototype-named eventType %s with 200",
    async (eventType) => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const callbacks = createAllCallbacks();
      const body = JSON.stringify({
        id: "evt_proto_123",
        eventType,
        created_at: 1789430400123,
        object: {
          id: "obj_123",
          object: "customer",
        },
      });

      const response = await Webhook({ webhookSecret, ...callbacks })(signedRawRequest(body));

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ message: "Webhook received" });
      for (const callback of Object.values(callbacks)) {
        expect(callback).not.toHaveBeenCalled();
      }
      expect(errorSpy).not.toHaveBeenCalled();
    },
  );

  it("rejects an unhandled event type with an invalid signature with 400", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const callbacks = createAllCallbacks();
    const body = JSON.stringify({
      id: "evt_credits_invalid_sig",
      eventType: "credits.granted",
      created_at: 1789430400123,
      object: {
        id: "cct_123",
        object: "customer_credits_grant",
      },
    });

    const response = await Webhook({ webhookSecret, ...callbacks })(
      signedRawRequest(body, "incorrect_secret"),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Invalid signature" });
    for (const callback of Object.values(callbacks)) {
      expect(callback).not.toHaveBeenCalled();
    }
  });

  it.each([
    ["invalid JSON", "not json"],
    ["empty body", ""],
    ["null JSON", "null"],
    ["array JSON", "[]"],
    ["missing eventType", "{}"],
    ["null eventType", '{"eventType":null}'],
    ["empty eventType", '{"eventType":""}'],
    [
      "empty eventType with known entity",
      '{"id":"evt_1","created_at":1,"eventType":"","object":{"id":"cust_1","object":"customer"}}',
    ],
    ["malformed known event missing envelope fields", '{"eventType":"checkout.completed"}'],
    [
      "malformed known event with unknown object kind",
      JSON.stringify({
        id: "evt_bad_known",
        created_at: 1789430400123,
        eventType: "checkout.completed",
        object: {
          id: "obj_123",
          object: "something_new",
        },
      }),
    ],
  ])("returns 500 for %s", async (_label, body) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const callbacks = createAllCallbacks();

    const response = await Webhook({ webhookSecret, ...callbacks })(signedRawRequest(body));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "Failed to process webhook" });
    for (const callback of Object.values(callbacks)) {
      expect(callback).not.toHaveBeenCalled();
    }
  });
});
