import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { creem } from "../index.js";
import type { CreemOptions } from "../types.js";
import { generateSignature } from "../utils.js";
import { mockCheckout, mockProduct, mockSubscription, mockUser } from "./fixtures.js";

// These tests go through Better Auth's real request handler. CREEM only sees the HTTP status, and
// a mocked `ctx.json` cannot tell whether a status reaches the response.

const secret = "whsec_http_test";
const nextYear = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
const hoursAgo = (hours: number) => Date.now() - hours * 60 * 60 * 1000;

/** The plugin's real SDK client runs; only the network is replaced. */
const creemApi = vi.fn<typeof fetch>();
beforeEach(() => {
  creemApi.mockReset().mockRejectedValue(new Error("CREEM cannot be reached"));
  vi.stubGlobal("fetch", creemApi);
});
afterEach(() => vi.unstubAllGlobals());

function currentSubscriptionIs(status: string, overrides: object = {}) {
  creemApi.mockImplementation(async () =>
    Response.json({
      ...mockSubscription,
      product: { ...mockProduct, external_id: null, metadata: {} },
      status,
      current_period_end_date: nextYear,
      ...overrides,
    }),
  );
}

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
  const deliver = (eventType: string, object: object, createdAt = Date.now()) =>
    send(JSON.stringify({ id: `evt_${eventType}`, created_at: createdAt, eventType, object }));

  return { auth, db, send, deliver };
}

const subscription = (status: string) => ({
  ...mockSubscription,
  status,
  current_period_end_date: nextYear,
});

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

describe("webhook reference IDs", () => {
  it("stores the customer when only the first user lookup fails", async () => {
    const { auth, db, deliver } = setup();
    const { adapter } = await auth.$context;
    vi.spyOn(adapter, "findOne").mockRejectedValueOnce(new Error("Statement timeout"));
    expect((await deliver("checkout.completed", mockCheckout)).status).toBe(200);
    expect(db.user[0].creemCustomerId).toBe(mockCheckout.customer!.id);
  });

  it("accepts a reference that the user table's ID type rejects", async () => {
    const { auth, db, deliver } = setup();
    const { adapter } = await auth.$context;
    const findOne = adapter.findOne.bind(adapter) as (args: any) => Promise<any>;
    vi.spyOn(adapter, "findOne").mockImplementation(async (args: any) => {
      if (args.model === "user") throw new Error("invalid input syntax for type uuid");
      return findOne(args);
    });

    expect((await deliver("checkout.completed", mockCheckout)).status).toBe(200);
    expect((await deliver("subscription.trialing", subscription("trialing"))).status).toBe(200);
    expect(db.creem_subscription[0].status).toBe("trialing");
  });

  it("answers 500 when the user table cannot be read", async () => {
    const { auth, deliver } = setup();
    const { adapter } = await auth.$context;
    vi.spyOn(adapter, "findOne").mockRejectedValue(new Error("Database unavailable"));
    vi.spyOn(adapter, "findMany").mockRejectedValue(new Error("Database unavailable"));
    expect((await deliver("checkout.completed", mockCheckout)).status).toBe(500);
  });
});

// CREEM retries for hours with the original payload, so a retry can arrive after newer events.
describe("late webhook retries", () => {
  it("does not ask CREEM for the current state of an event that arrives in time", async () => {
    const { deliver } = setup();
    await deliver("checkout.completed", mockCheckout);
    await deliver("subscription.active", subscription("active"));
    expect(creemApi).not.toHaveBeenCalled();
  });

  it("does not pause a resumed subscription", async () => {
    const onRevokeAccess = vi.fn();
    const onSubscriptionPaused = vi.fn();
    const { db, deliver } = setup({ onRevokeAccess, onSubscriptionPaused });
    await deliver("checkout.completed", mockCheckout);
    currentSubscriptionIs("active");

    const response = await deliver("subscription.paused", subscription("paused"), hoursAgo(6));
    expect(response.status).toBe(200);
    expect(db.creem_subscription[0].status).toBe("active");
    expect(onRevokeAccess).not.toHaveBeenCalled();
    // The event did happen, so its own callback reports it as it was sent.
    expect(onSubscriptionPaused).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: "paused" }),
      expect.anything(),
    );
  });

  it.each(["paused", "canceled"])("does not grant access to a %s subscription", async (status) => {
    const onGrantAccess = vi.fn();
    const onSubscriptionActive = vi.fn();
    const { db, deliver } = setup({ onGrantAccess, onSubscriptionActive });
    await deliver("checkout.completed", mockCheckout);
    currentSubscriptionIs(status);

    await deliver("subscription.active", subscription("active"), hoursAgo(1));
    expect(db.creem_subscription[0].status).toBe(status);
    expect(onGrantAccess).not.toHaveBeenCalled();
    expect(onSubscriptionActive).toHaveBeenCalledTimes(1);
  });

  it("applies without persistence too", async () => {
    const onGrantAccess = vi.fn();
    const onRevokeAccess = vi.fn();
    const { deliver } = setup({ persistSubscriptions: false, onGrantAccess, onRevokeAccess });
    currentSubscriptionIs("canceled");
    await deliver("subscription.active", subscription("active"), hoursAgo(1));
    expect(onGrantAccess).not.toHaveBeenCalled();
    currentSubscriptionIs("active");
    await deliver("subscription.paused", subscription("paused"), hoursAgo(1));
    expect(onRevokeAccess).not.toHaveBeenCalled();
  });

  it("still delivers a late event that holds, with the current status and period", async () => {
    const onGrantAccess = vi.fn();
    const { db, deliver } = setup({ onGrantAccess });
    await deliver("checkout.completed", mockCheckout);
    currentSubscriptionIs("scheduled_cancel");

    await deliver("subscription.active", mockSubscription, hoursAgo(1));
    expect(db.creem_subscription[0]).toMatchObject({
      status: "scheduled_cancel",
      cancelAtPeriodEnd: true,
      periodEnd: new Date(nextYear),
    });
    expect(onGrantAccess).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        reason: "subscription_active",
        status: "scheduled_cancel",
        current_period_end_date: nextYear,
      }),
      expect.anything(),
    );
  });

  it("does not expire a subscription that was renewed", async () => {
    const onRevokeAccess = vi.fn();
    const { db, deliver } = setup({ onRevokeAccess });
    await deliver("checkout.completed", mockCheckout);
    currentSubscriptionIs("active");

    await deliver("subscription.expired", mockSubscription, hoursAgo(6));
    expect(db.creem_subscription[0]).toMatchObject({
      status: "active",
      periodEnd: new Date(nextYear),
    });
    expect(onRevokeAccess).not.toHaveBeenCalled();
  });

  it("expires a subscription that was not renewed", async () => {
    const onRevokeAccess = vi.fn();
    const { db, deliver } = setup({ onRevokeAccess });
    await deliver("checkout.completed", mockCheckout);
    // CREEM reports the end of an unpaid period without changing the subscription's status.
    currentSubscriptionIs("active", { current_period_end_date: "2025-01-01T00:00:00.000Z" });

    await deliver("subscription.expired", mockSubscription, hoursAgo(6));
    expect(db.creem_subscription[0].status).toBe("expired");
    expect(onRevokeAccess).toHaveBeenCalledTimes(1);
  });

  it("stores a retried checkout as canceled when the cancellation came first", async () => {
    const { auth, db, deliver } = setup();
    await failNextWrite(auth, "create", "creem_subscription");
    currentSubscriptionIs("active");
    expect((await deliver("checkout.completed", mockCheckout, hoursAgo(1))).status).toBe(500);
    await deliver("subscription.canceled", subscription("canceled"));
    currentSubscriptionIs("canceled");

    expect((await deliver("checkout.completed", mockCheckout, hoursAgo(1))).status).toBe(200);
    expect(db.creem_subscription).toHaveLength(1);
    expect(db.creem_subscription[0].status).toBe("canceled");
  });

  it("records a late payment without granting access to a canceled subscription", async () => {
    const onGrantAccess = vi.fn();
    const onSubscriptionPaid = vi.fn();
    const { deliver } = setup({ onGrantAccess, onSubscriptionPaid });
    currentSubscriptionIs("canceled");
    await deliver("subscription.paid", subscription("active"), hoursAgo(1));
    expect(onGrantAccess).not.toHaveBeenCalled();
    expect(onSubscriptionPaid).toHaveBeenCalledTimes(1);
  });

  it("uses the current product for access and the paid product for the payment", async () => {
    const onGrantAccess = vi.fn();
    const onSubscriptionPaid = vi.fn();
    const { db, deliver } = setup({ onGrantAccess, onSubscriptionPaid });
    await deliver("checkout.completed", mockCheckout);
    currentSubscriptionIs("active", {
      product: { ...mockProduct, external_id: null, metadata: {}, id: "prod_upgraded" },
    });

    const paid = { ...mockSubscription, current_period_end_date: "2025-01-01T00:00:00.000Z" };
    await deliver("subscription.paid", paid, hoursAgo(1));
    expect(db.creem_subscription[0].productId).toBe("prod_upgraded");
    expect(onGrantAccess.mock.calls[0][0]).toMatchObject({
      product: { id: "prod_upgraded", name: mockProduct.name },
      customer: { email: mockSubscription.customer.email },
      metadata: { referenceId: "user_123" },
      current_period_end_date: nextYear,
    });
    expect(onSubscriptionPaid.mock.calls[0][0]).toMatchObject({
      product: { id: mockProduct.id },
      current_period_end_date: paid.current_period_end_date,
    });
  });

  it("keeps the transaction of a late payment when a newer one followed", async () => {
    const onGrantAccess = vi.fn();
    const { deliver } = setup({ onGrantAccess });
    await deliver("checkout.completed", mockCheckout);
    currentSubscriptionIs("active", { last_transaction_id: "tran_newer" });
    const paid = { ...mockSubscription, last_transaction_id: "tran_first" };
    await deliver("subscription.paid", paid, hoursAgo(1));
    expect(onGrantAccess.mock.calls[0][0]).toMatchObject({
      last_transaction_id: "tran_first",
      current_period_end_date: nextYear,
    });
  });

  it("creates the subscription of a late checkout with the current product", async () => {
    const { db, deliver } = setup();
    currentSubscriptionIs("active", {
      product: { ...mockProduct, external_id: null, metadata: {}, id: "prod_upgraded" },
    });
    await deliver("checkout.completed", mockCheckout, hoursAgo(1));
    expect(db.creem_subscription[0]).toMatchObject({
      productId: "prod_upgraded",
      periodEnd: new Date(nextYear),
    });
  });

  it.each(["subscription.active", "subscription.paid", "subscription.update"])(
    "does not reopen an expired period for a late %s",
    async (eventType) => {
      const onGrantAccess = vi.fn();
      const { db, deliver } = setup({ onGrantAccess });
      await deliver("checkout.completed", mockCheckout);
      await deliver("subscription.expired", mockSubscription);
      // CREEM's own status stays active when a period ends without a renewal.
      currentSubscriptionIs("active", {
        current_period_end_date: new Date(mockSubscription.current_period_end_date).toISOString(),
      });
      await deliver(eventType, mockSubscription, hoursAgo(6));
      expect(db.creem_subscription[0].status).toBe("expired");
      expect(onGrantAccess).not.toHaveBeenCalled();
    },
  );

  it.each(["unreachable", 408, 429, 503])(
    "answers 500 and changes nothing when the lookup fails temporarily: %s",
    async (failure) => {
      const onRevokeAccess = vi.fn();
      const onSubscriptionPaused = vi.fn();
      const { db, deliver } = setup({ onRevokeAccess, onSubscriptionPaused });
      await deliver("checkout.completed", mockCheckout);
      if (typeof failure === "number") {
        creemApi.mockImplementation(async () => Response.json({}, { status: failure }));
      }
      const response = await deliver("subscription.paused", subscription("paused"), hoursAgo(1));
      expect(response.status).toBe(500);
      expect(creemApi).toHaveBeenCalledTimes(1);
      expect(db.creem_subscription[0].status).toBe("active");
      expect(onRevokeAccess).not.toHaveBeenCalled();
      expect(onSubscriptionPaused).toHaveBeenCalledTimes(1);
    },
  );

  it("answers 500 and changes nothing when the connection breaks off during the answer", async () => {
    const onRevokeAccess = vi.fn();
    const { db, deliver } = setup({ onRevokeAccess });
    await deliver("checkout.completed", mockCheckout);
    creemApi.mockImplementation(async () => {
      const body = new ReadableStream({
        start: (stream) => stream.enqueue(new TextEncoder().encode('{"id":')),
        pull: (stream) => stream.error(new TypeError("terminated")),
      });
      return new Response(body, { headers: { "content-type": "application/json" } });
    });
    const response = await deliver("subscription.paused", subscription("paused"), hoursAgo(1));
    expect(response.status).toBe(500);
    expect(db.creem_subscription[0].status).toBe("active");
    expect(onRevokeAccess).not.toHaveBeenCalled();
  });

  it("fulfills a late checkout while CREEM cannot be reached, and stores it on the retry", async () => {
    const onCheckoutCompleted = vi.fn();
    const { db, deliver } = setup({ onCheckoutCompleted });
    expect((await deliver("checkout.completed", mockCheckout, hoursAgo(1))).status).toBe(500);
    expect(onCheckoutCompleted).toHaveBeenCalledTimes(1);
    expect(db.creem_subscription).toHaveLength(0);

    currentSubscriptionIs("active");
    expect((await deliver("checkout.completed", mockCheckout, hoursAgo(1))).status).toBe(200);
    expect(db.creem_subscription).toHaveLength(1);
  });

  it("does not ask CREEM when the answer would not be used", async () => {
    const onCheckoutCompleted = vi.fn();
    const onSubscriptionPaid = vi.fn();
    const callbacks = { onCheckoutCompleted, onSubscriptionPaid };
    const { deliver } = setup({ persistSubscriptions: false, ...callbacks });
    const paid = subscription("active");
    expect((await deliver("checkout.completed", mockCheckout, hoursAgo(1))).status).toBe(200);
    expect((await deliver("subscription.paid", paid, hoursAgo(1))).status).toBe(200);
    expect(onCheckoutCompleted).toHaveBeenCalledTimes(1);
    expect(onSubscriptionPaid).toHaveBeenCalledTimes(1);
    expect(creemApi).not.toHaveBeenCalled();
  });

  it.each([
    ["paid", ["onRevokeAccess", "onSubscriptionScheduledCancel"]],
    ["paused", ["onGrantAccess", "onSubscriptionScheduledCancel"]],
    ["scheduled_cancel", ["onGrantAccess", "onRevokeAccess"]],
    ["past_due", ["onGrantAccess", "onRevokeAccess", "onSubscriptionScheduledCancel"]],
  ])(
    "does not ask CREEM about a late %s event for callbacks it never runs",
    async (type, names) => {
      const callbacks = Object.fromEntries(names.map((name) => [name, vi.fn()]));
      const { deliver } = setup({ persistSubscriptions: false, ...callbacks });
      const status = type === "paid" ? "active" : type;
      const response = await deliver(`subscription.${type}`, subscription(status), hoursAgo(1));
      expect(response.status).toBe(200);
      expect(creemApi).not.toHaveBeenCalled();
    },
  );

  it("does not ask CREEM about a late checkout whose subscription is already stored", async () => {
    const { db, deliver } = setup();
    await deliver("checkout.completed", mockCheckout);
    expect((await deliver("checkout.completed", mockCheckout, hoursAgo(1))).status).toBe(200);
    expect(db.creem_subscription).toHaveLength(1);
    expect(creemApi).not.toHaveBeenCalled();
  });

  it.each(["answers", "refuses"])(
    "does not store a late checkout twice when another delivery finishes before CREEM %s",
    async (outcome) => {
      const { db, deliver } = setup();
      currentSubscriptionIs("active");
      const answer = creemApi.getMockImplementation()!;
      creemApi.mockImplementationOnce(async (...args) => {
        await deliver("checkout.completed", mockCheckout);
        return outcome === "answers" ? answer(...args) : Response.json({}, { status: 403 });
      });
      expect((await deliver("checkout.completed", mockCheckout, hoursAgo(1))).status).toBe(200);
      expect(db.creem_subscription).toHaveLength(1);
    },
  );

  it("revokes access although the expiry of a subscription set to cancel cannot be stored", async () => {
    const onRevokeAccess = vi.fn();
    const { auth, deliver } = setup({ onRevokeAccess });
    await deliver("checkout.completed", mockCheckout);
    await failNextWrite(auth, "update", "creem_subscription");
    const ended = { ...mockSubscription, status: "scheduled_cancel" };
    expect((await deliver("subscription.expired", ended)).status).toBe(500);
    expect(onRevokeAccess).toHaveBeenCalledTimes(1);
  });

  it("revokes access for a late cancellation without asking CREEM", async () => {
    const onRevokeAccess = vi.fn();
    const { db, deliver } = setup({ onRevokeAccess });
    await deliver("checkout.completed", mockCheckout);
    await deliver("subscription.canceled", subscription("canceled"), hoursAgo(1));
    expect(db.creem_subscription[0].status).toBe("canceled");
    expect(onRevokeAccess).toHaveBeenCalledTimes(1);
    expect(creemApi).not.toHaveBeenCalled();
  });

  it("expires a subscription whose renewal was declined, until the payment succeeds", async () => {
    const onRevokeAccess = vi.fn();
    const onGrantAccess = vi.fn();
    const { db, deliver } = setup({ onRevokeAccess, onGrantAccess });
    await deliver("checkout.completed", mockCheckout);
    // A declined renewal also moves the period on.
    currentSubscriptionIs("past_due");
    await deliver("subscription.expired", mockSubscription, hoursAgo(1));
    expect(db.creem_subscription[0].status).toBe("expired");
    expect(onRevokeAccess).toHaveBeenCalledTimes(1);
    await deliver("subscription.past_due", subscription("past_due"), hoursAgo(1));
    expect(db.creem_subscription[0].status).toBe("expired");

    currentSubscriptionIs("active");
    await deliver("subscription.paid", subscription("active"), hoursAgo(1));
    expect(db.creem_subscription[0].status).toBe("active");
    expect(onGrantAccess).toHaveBeenCalledTimes(1);
  });

  it("holds the scheduled-cancel callback back when the write fails, whatever the payload's status", async () => {
    const onSubscriptionScheduledCancel = vi.fn();
    const { auth, deliver } = setup({ onSubscriptionScheduledCancel });
    await deliver("checkout.completed", mockCheckout);
    await failNextWrite(auth, "update", "creem_subscription");
    const reverted = subscription("active");
    expect((await deliver("subscription.scheduled_cancel", reverted)).status).toBe(500);
    expect(onSubscriptionScheduledCancel).not.toHaveBeenCalled();
  });

  it.each([
    ["the key may not read subscriptions", () => Response.json({}, { status: 403 })],
    ["the response cannot be read", () => Response.json({ id: "sub_test_789" })],
  ])("processes the event as delivered when %s", async (_reason, respond) => {
    const onGrantAccess = vi.fn();
    const { db, deliver } = setup({ onGrantAccess });
    await deliver("checkout.completed", mockCheckout);
    creemApi.mockImplementation(async () => respond());
    const response = await deliver("subscription.paid", subscription("active"), hoursAgo(1));
    expect(response.status).toBe(200);
    expect(db.creem_subscription[0].periodEnd).toEqual(new Date(nextYear));
    expect(onGrantAccess).toHaveBeenCalledTimes(1);
  });

  it("does not announce a scheduled cancellation that was undone", async () => {
    const onSubscriptionScheduledCancel = vi.fn();
    const { db, deliver } = setup({ onSubscriptionScheduledCancel });
    await deliver("checkout.completed", mockCheckout);
    currentSubscriptionIs("active");
    const scheduled = subscription("scheduled_cancel");
    expect((await deliver("subscription.scheduled_cancel", scheduled, hoursAgo(1))).status).toBe(
      200,
    );
    expect(db.creem_subscription[0].status).toBe("active");
    expect(onSubscriptionScheduledCancel).not.toHaveBeenCalled();
  });
});

describe("events that arrive out of order", () => {
  it.each(["active", "trialing"])("does not reopen a canceled subscription for %s", async (s) => {
    const onGrantAccess = vi.fn();
    const { auth, db, deliver } = setup({ onGrantAccess });
    await deliver("checkout.completed", mockCheckout);
    await deliver("subscription.canceled", subscription("canceled"));
    // The trial marker is stored separately. Its failure must not bring the access back.
    await failNextWrite(auth, "update", "user");

    const response = await deliver(`subscription.${s}`, subscription(s));
    expect(response.status).toBe(s === "trialing" ? 500 : 200);
    expect(db.creem_subscription[0].status).toBe("canceled");
    expect(onGrantAccess).not.toHaveBeenCalled();
  });

  it("does not overwrite a cancellation that finishes during the write", async () => {
    const onGrantAccess = vi.fn();
    const { auth, db, deliver } = setup({ onGrantAccess });
    await deliver("checkout.completed", mockCheckout);
    const { adapter } = await auth.$context;
    const update = adapter.update.bind(adapter) as (args: any) => Promise<any>;
    vi.spyOn(adapter, "update").mockImplementationOnce(async (args: any) => {
      await deliver("subscription.canceled", subscription("canceled"));
      return update(args);
    });

    expect((await deliver("subscription.active", subscription("active"))).status).toBe(200);
    expect(db.creem_subscription[0].status).toBe("canceled");
    expect(onGrantAccess).not.toHaveBeenCalled();
  });

  it.each(["canceled", "expired", "paused", "past_due"])(
    "keeps a stored %s status when checkout.completed is repeated",
    async (status) => {
      const { db, deliver } = setup();
      await deliver("checkout.completed", mockCheckout);
      await deliver(`subscription.${status}`, {
        ...subscription(status),
        current_period_end_date: "2025-01-01T00:00:00.000Z",
      });
      expect((await deliver("checkout.completed", mockCheckout)).status).toBe(200);
      expect(db.creem_subscription).toHaveLength(1);
      expect(db.creem_subscription[0].status).toBe(status);
    },
  );

  // `row` is what an earlier cancellation left behind: stored, or lost because its write failed.
  it.each([
    ["stored", "in time", 0],
    ["stored", "late", 6],
    ["lost", "late", 6],
  ])(
    "keeps a subscription canceled (%s) when its last period is reported as expired %s",
    async (row, _when, hours) => {
      const onSubscriptionExpired = vi.fn();
      const onRevokeAccess = vi.fn();
      const onGrantAccess = vi.fn();
      const { db, deliver } = setup({ onSubscriptionExpired, onRevokeAccess, onGrantAccess });
      await deliver("checkout.completed", mockCheckout);
      if (row === "stored") await deliver("subscription.canceled", subscription("canceled"));
      onRevokeAccess.mockClear();

      const ended = { ...mockSubscription, status: "canceled" };
      currentSubscriptionIs("canceled", { current_period_end_date: "2025-01-01T00:00:00.000Z" });
      expect((await deliver("subscription.expired", ended, hoursAgo(hours))).status).toBe(200);
      expect(db.creem_subscription[0].status).toBe("canceled");
      expect(onSubscriptionExpired).toHaveBeenCalledTimes(1);
      expect(onRevokeAccess).toHaveBeenCalledTimes(1);

      // So a payment that is retried afterwards stays out, even if CREEM refuses the lookup.
      creemApi.mockImplementation(async () => Response.json({}, { status: 403 }));
      await deliver("subscription.paid", subscription("active"), hoursAgo(12));
      expect(db.creem_subscription[0].status).toBe("canceled");
      expect(onGrantAccess).not.toHaveBeenCalled();
    },
  );

  it("does not reopen an expired subscription for a payment whose period is over", async () => {
    const onGrantAccess = vi.fn();
    const { db, deliver } = setup({ onGrantAccess });
    await deliver("checkout.completed", mockCheckout);
    await deliver("subscription.expired", mockSubscription);
    const ended = {
      ...mockSubscription,
      status: "scheduled_cancel",
      current_period_end_date: "2025-01-01T00:00:00.000Z",
    };
    await deliver("subscription.paid", ended);
    expect(db.creem_subscription[0].status).toBe("expired");
    expect(onGrantAccess).not.toHaveBeenCalled();
  });

  it.each([
    ["in time", 0],
    ["late", 6],
  ])(
    "lets a payment that arrives %s follow an expired period when the customer has canceled since",
    async (_when, hours) => {
      const onGrantAccess = vi.fn();
      const { db, deliver } = setup({ onGrantAccess });
      await deliver("checkout.completed", mockCheckout);
      await deliver("subscription.expired", mockSubscription);
      const scheduled = subscription("scheduled_cancel");
      // The scheduled cancellation alone does not reopen the subscription.
      await deliver("subscription.scheduled_cancel", scheduled);
      expect(db.creem_subscription[0].status).toBe("expired");

      currentSubscriptionIs("scheduled_cancel");
      await deliver("subscription.paid", scheduled, hoursAgo(hours));
      expect(db.creem_subscription[0]).toMatchObject({
        status: "scheduled_cancel",
        cancelAtPeriodEnd: true,
        periodEnd: new Date(nextYear),
      });
      expect(onGrantAccess).toHaveBeenCalledTimes(1);
    },
  );

  it("lets a payment follow an expired period", async () => {
    const onGrantAccess = vi.fn();
    const { db, deliver } = setup({ onGrantAccess });
    await deliver("checkout.completed", mockCheckout);
    await deliver("subscription.expired", mockSubscription);
    expect(db.creem_subscription[0].status).toBe("expired");
    await deliver("subscription.paid", subscription("active"));
    expect(db.creem_subscription[0].status).toBe("active");
    expect(onGrantAccess).toHaveBeenCalledTimes(1);
  });
});
