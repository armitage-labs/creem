import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it, vi } from "vitest";
import { creem } from "../index.js";
import type { CreemOptions } from "../types.js";
import { generateSignature } from "../utils.js";
import { mockCheckout, mockSubscription, mockUser } from "./fixtures.js";

// These tests go through Better Auth's real request handler. CREEM only sees the HTTP status, and
// a mocked `ctx.json` cannot tell whether a status reaches the response.

const secret = "whsec_http_test";

function setup(options: Partial<CreemOptions> = {}) {
  const db: Record<string, any[]> = {
    user: [{ ...mockUser, id: "user_123", creemCustomerId: null, hadTrial: false }],
    session: [],
    account: [],
    verification: [],
    creem_subscription: [],
  };
  const auth = betterAuth({
    baseURL: "https://example.com",
    secret: "a-test-secret-that-is-long-enough-for-better-auth",
    database: memoryAdapter(db),
    logger: { disabled: true },
    telemetry: { enabled: false },
    plugins: [creem({ apiKey: "creem_test_key", webhookSecret: secret, ...options })],
  });

  const send = async (body: string, signature?: string) =>
    auth.handler(
      new Request("https://example.com/api/auth/creem/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "creem-signature": signature ?? (await generateSignature(body, secret)),
        },
        body,
      }),
    );
  const deliver = (eventType: string, object: object) =>
    send(JSON.stringify({ id: `evt_${eventType}`, created_at: 1896000000, eventType, object }));

  return { auth, db, send, deliver };
}

/** Makes the next write to `model` fail, as a short database outage would. */
async function failNextWrite(
  auth: ReturnType<typeof setup>["auth"],
  method: "create" | "update",
  model: string,
) {
  const { adapter } = await auth.$context;
  const original = adapter[method].bind(adapter) as (args: any) => Promise<any>;
  let failed = false;
  vi.spyOn(adapter, method).mockImplementation(async (args: any) => {
    if (!failed && args.model === model) {
      failed = true;
      throw new Error("Database unavailable");
    }
    return original(args);
  });
}

describe("webhook HTTP responses", () => {
  it("answers 200 for a processed event", async () => {
    const { db, deliver } = setup();
    const response = await deliver("checkout.completed", mockCheckout);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: "Webhook received" });
    expect(db.creem_subscription).toHaveLength(1);
  });

  it("answers 400 for an invalid signature and runs no callback", async () => {
    const onCheckoutCompleted = vi.fn();
    const { send } = setup({ onCheckoutCompleted });
    const response = await send("{}", "bad_signature");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid signature" });
    expect(onCheckoutCompleted).not.toHaveBeenCalled();
  });

  it("answers 500 when a callback throws, and 200 once the retry succeeds", async () => {
    const onCheckoutCompleted = vi.fn().mockRejectedValueOnce(new Error("Email service down"));
    const { db, deliver } = setup({ onCheckoutCompleted });

    const failed = await deliver("checkout.completed", mockCheckout);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "Failed to process webhook" });

    expect((await deliver("checkout.completed", mockCheckout)).status).toBe(200);
    expect(onCheckoutCompleted).toHaveBeenCalledTimes(2);
    expect(db.creem_subscription).toHaveLength(1);
  });

  it.each(["not json", "{}", '{"eventType":"checkout.completed"}'])(
    "answers 500 for a signed payload it cannot read: %s",
    async (body) => {
      const { send } = setup();
      expect((await send(body)).status).toBe(500);
    },
  );

  // An endpoint without an event filter receives every CREEM event. An error status would make
  // CREEM retry these and report the endpoint as down.
  it.each(["credits.granted", "marketplace.grant.requested", "some.future_event", "toString"])(
    "acknowledges %s, which the plugin does not handle",
    async (eventType) => {
      const { deliver } = setup();
      const response = await deliver(eventType, { id: "obj_1", object: "something_new" });
      expect(response.status).toBe(200);
    },
  );
});

describe("webhook persistence failures", () => {
  it("answers 500 when the subscription cannot be created, and stores it on the retry", async () => {
    const onCheckoutCompleted = vi.fn();
    const { auth, db, deliver } = setup({ onCheckoutCompleted });
    await failNextWrite(auth, "create", "creem_subscription");

    expect((await deliver("checkout.completed", mockCheckout)).status).toBe(500);
    expect(db.creem_subscription).toHaveLength(0);
    // The app's own provisioning does not depend on the plugin's tables.
    expect(onCheckoutCompleted).toHaveBeenCalledTimes(1);

    expect((await deliver("checkout.completed", mockCheckout)).status).toBe(200);
    expect(db.creem_subscription).toHaveLength(1);
  });

  it("answers 500 when the customer ID cannot be stored, but still stores the subscription", async () => {
    const { auth, db, deliver } = setup();
    await failNextWrite(auth, "update", "user");

    expect((await deliver("checkout.completed", mockCheckout)).status).toBe(500);
    expect(db.creem_subscription).toHaveLength(1);
    expect(db.user[0].creemCustomerId).toBeNull();

    expect((await deliver("checkout.completed", mockCheckout)).status).toBe(200);
    expect(db.user[0].creemCustomerId).toBe(mockCheckout.customer!.id);
  });

  it("answers 500 when a renewal cannot be stored, still grants access, and stores it on the retry", async () => {
    const onGrantAccess = vi.fn();
    const { auth, db, deliver } = setup({ onGrantAccess });
    await deliver("checkout.completed", mockCheckout);
    await failNextWrite(auth, "update", "creem_subscription");
    const renewed = { ...mockSubscription, current_period_end_date: "2031-01-01T00:00:00.000Z" };

    expect((await deliver("subscription.paid", renewed)).status).toBe(500);
    expect(onGrantAccess).toHaveBeenCalledTimes(1);

    expect((await deliver("subscription.paid", renewed)).status).toBe(200);
    expect(db.creem_subscription[0].periodEnd).toEqual(new Date(renewed.current_period_end_date));
  });

  it("answers 500 when the trial cannot be recorded", async () => {
    const { auth, db, deliver } = setup();
    await deliver("checkout.completed", mockCheckout);
    await failNextWrite(auth, "update", "user");
    const trialing = { ...mockSubscription, status: "trialing" };

    expect((await deliver("subscription.trialing", trialing)).status).toBe(500);
    expect((await deliver("subscription.trialing", trialing)).status).toBe(200);
    expect(db.user[0].hadTrial).toBe(true);
  });
});

// Failed deliveries are retried for hours, so a retry can arrive after newer events.
describe("late webhook retries", () => {
  it.each(["subscription.active", "subscription.trialing", "subscription.paid"])(
    "does not reopen a canceled subscription for a late %s",
    async (eventType) => {
      const onGrantAccess = vi.fn();
      const { db, deliver } = setup({ onGrantAccess });
      await deliver("checkout.completed", mockCheckout);
      await deliver("subscription.canceled", { ...mockSubscription, status: "canceled" });

      const status = eventType === "subscription.trialing" ? "trialing" : "active";
      const response = await deliver(eventType, { ...mockSubscription, status });
      expect(response.status).toBe(200);
      expect(db.creem_subscription[0].status).toBe("canceled");
      expect(onGrantAccess).not.toHaveBeenCalled();
    },
  );

  it.each(["canceled", "expired", "paused", "past_due"])(
    "keeps a stored %s status when checkout.completed is retried",
    async (status) => {
      const { db, deliver } = setup();
      await deliver("checkout.completed", mockCheckout);
      await deliver(`subscription.${status}`, { ...mockSubscription, status });

      expect((await deliver("checkout.completed", mockCheckout)).status).toBe(200);
      expect(db.creem_subscription).toHaveLength(1);
      expect(db.creem_subscription[0].status).toBe(status);
    },
  );

  it("lets a payment reopen an expired subscription", async () => {
    const onGrantAccess = vi.fn();
    const { db, deliver } = setup({ onGrantAccess });
    await deliver("checkout.completed", mockCheckout);
    await deliver("subscription.expired", { ...mockSubscription, status: "expired" });

    await deliver("subscription.paid", { ...mockSubscription, status: "active" });
    expect(db.creem_subscription[0].status).toBe("active");
    expect(onGrantAccess).toHaveBeenCalledTimes(1);
  });
});
