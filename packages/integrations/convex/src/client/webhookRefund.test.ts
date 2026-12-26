/// <reference types="vite/client" />
import { beforeEach, describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import type { FunctionReference } from "convex/server";
import { Creem } from "./index.js";
import schema from "../component/schema.js";
import { api } from "../component/_generated/api.js";
import type { ComponentApi } from "../component/_generated/component.js";

// Signed webhooks through the real route handler, against the real component
// functions: a fully refunded one-time order must stop granting its product.
const modules = import.meta.glob("../component/**/*.ts");
const SECRET = "webhook-refund-secret";

const ENTITY = "user_a";
const CUSTOMER = "cust_a";
const PRODUCT = "prod_lifetime";
const ORDER = "ord_lifetime";
const PAID_AT = "2026-02-01T00:00:00.000Z";
const REFUNDED_AT = "2026-02-05T00:00:00.000Z";

type Handler = (ctx: unknown, request: unknown) => Promise<Response>;

const sign = async (body: string) => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(body),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

const customerPayload = {
  id: CUSTOMER,
  object: "customer",
  email: "buyer@example.com",
  name: "Buyer",
  country: "US",
  created_at: PAID_AT,
  updated_at: PAID_AT,
  mode: "test",
};

// Creem keeps the order `paid` after a refund.
const orderPayload = (overrides: Record<string, unknown> = {}) => ({
  id: ORDER,
  object: "order",
  customer: CUSTOMER,
  product: PRODUCT,
  transaction: "tran_lifetime",
  amount: 2000,
  currency: "USD",
  sub_total: 2000,
  tax_amount: 0,
  amount_due: 2000,
  amount_paid: 2000,
  status: "paid",
  type: "onetime",
  created_at: PAID_AT,
  updated_at: PAID_AT,
  mode: "test",
  ...overrides,
});

const checkoutCompleted = {
  id: "evt_checkout",
  eventType: "checkout.completed",
  created_at: Date.parse(PAID_AT),
  object: {
    id: "ch_lifetime",
    object: "checkout",
    request_id: "req_lifetime",
    product: {
      id: PRODUCT,
      object: "product",
      name: "Lifetime",
      description: "Lifetime access",
      price: 2000,
      currency: "USD",
      billing_type: "onetime",
      billing_period: "once",
      status: "active",
      tax_mode: "exclusive",
      tax_category: "saas",
      external_id: null,
      metadata: null,
      default_success_url: null,
      created_at: PAID_AT,
      updated_at: PAID_AT,
      mode: "test",
    },
    units: 1,
    success_url: "https://example.com/success",
    customer: customerPayload,
    order: orderPayload(),
    status: "completed",
    mode: "test",
    metadata: { convexBillingEntityId: ENTITY },
  },
};

const refundCreated = ({
  refundAmount = 2000,
  refundedAmount = refundAmount,
  refund = {},
  order = {},
}: {
  refundAmount?: number;
  /** Everything refunded so far, when earlier refunds came first. */
  refundedAmount?: number;
  refund?: Record<string, unknown>;
  order?: Record<string, unknown>;
} = {}) => ({
  id: "evt_refund",
  eventType: "refund.created",
  created_at: Date.parse(REFUNDED_AT),
  object: {
    id: "ref_lifetime",
    object: "refund",
    status: "succeeded",
    refund_amount: refundAmount,
    refund_currency: "USD",
    reason: "requested_by_customer",
    transaction: {
      id: "tran_lifetime",
      object: "transaction",
      amount: 2000,
      amount_paid: 2000,
      currency: "USD",
      type: "payment",
      tax_country: "US",
      tax_amount: 0,
      status: refundedAmount >= 2000 ? "refunded" : "partialRefund",
      refunded_amount: refundedAmount,
      order: ORDER,
      customer: CUSTOMER,
      created_at: Date.parse(PAID_AT),
      mode: "test",
    },
    checkout: "ch_lifetime",
    order: orderPayload(order),
    customer: customerPayload,
    created_at: Date.parse(REFUNDED_AT),
    mode: "test",
    ...refund,
  },
});

describe("refund.created on a one-time order", () => {
  let t: ReturnType<typeof convexTest>;
  let creem: Creem;
  let handler: Handler;
  let ctx: { runQuery: unknown; runMutation: unknown; runAction: unknown };

  const send = async (payload: unknown) => {
    const body = JSON.stringify(payload);
    const response = await handler(ctx, {
      body: true,
      text: async () => body,
      headers: new Map([["creem-signature", await sign(body)]]),
    });
    expect(response.status).toBe(202);
  };

  /** What the pricing card and the access checks read. */
  const billing = async () => {
    const model = await creem.getBillingModel(ctx as never, {
      entityId: ENTITY,
    });
    return {
      owned: model.ownedProductIds,
      access: model.snapshot?.access.flatMap((item) =>
        item.kind === "one_time" ? [item.productId] : [],
      ),
    };
  };

  const storedOrder = () => t.query(api.lib.getOrder, { id: ORDER });

  beforeEach(() => {
    t = convexTest(schema, modules);
    creem = new Creem(api as unknown as ComponentApi, {
      apiKey: "k",
      webhookSecret: SECRET,
    });
    const capture: { handler?: Handler } = {};
    creem.registerRoutes(
      {
        route: (config: { handler: { _handler: Handler } }) => {
          capture.handler = config.handler._handler;
        },
      } as never,
      { path: "/creem/events" },
    );
    handler = capture.handler as Handler;
    ctx = {
      runQuery: (ref: unknown, args: unknown) =>
        t.query(
          ref as FunctionReference<"query">,
          args as Record<string, unknown>,
        ),
      runMutation: (ref: unknown, args: unknown) =>
        t.mutation(
          ref as FunctionReference<"mutation">,
          args as Record<string, unknown>,
        ),
      runAction: async () => {},
    };
  });

  it("takes the product away after a full refund and keeps the rest of the order", async () => {
    await send(checkoutCompleted);
    const paid = await storedOrder();
    expect(await billing()).toEqual({ owned: [PRODUCT], access: [PRODUCT] });

    await send(refundCreated());

    expect(await billing()).toEqual({ owned: [], access: [] });
    expect(await t.query(api.lib.listUserOrders, { entityId: ENTITY })).toEqual(
      [{ ...paid, status: "refunded", updatedAt: REFUNDED_AT }],
    );
    expect(paid?.checkoutId).toBe("ch_lifetime");
  });

  it("stays refunded when the checkout is delivered again", async () => {
    await send(checkoutCompleted);
    await send(refundCreated());
    await send(checkoutCompleted);

    expect((await storedOrder())?.status).toBe("refunded");
    expect(await billing()).toEqual({ owned: [], access: [] });
  });

  it("stays refunded, with its owner, when the refund arrives before the checkout", async () => {
    await send(refundCreated());
    await send(checkoutCompleted);

    expect(await storedOrder()).toMatchObject({
      status: "refunded",
      entityId: ENTITY,
      customerId: CUSTOMER,
      checkoutId: "ch_lifetime",
    });
    expect(await billing()).toEqual({ owned: [], access: [] });
  });

  it("takes the product away once partial refunds add up to the full amount", async () => {
    await send(checkoutCompleted);
    await send(refundCreated({ refundAmount: 500 }));
    expect(await billing()).toEqual({ owned: [PRODUCT], access: [PRODUCT] });

    await send(refundCreated({ refundAmount: 1500, refundedAmount: 2000 }));
    expect(await billing()).toEqual({ owned: [], access: [] });
  });

  it("takes the product away when the refund names a stored order by id only", async () => {
    await send(checkoutCompleted);
    expect(await billing()).toEqual({ owned: [PRODUCT], access: [PRODUCT] });

    await send(refundCreated({ refund: { order: ORDER } }));

    expect((await storedOrder())?.status).toBe("refunded");
    expect(await billing()).toEqual({ owned: [], access: [] });
  });

  it.each([
    ["a partial refund", refundCreated({ refundAmount: 500 })],
    [
      "a refund that has not succeeded",
      refundCreated({ refund: { status: "pending" } }),
    ],
  ])("leaves the order alone on %s", async (_label, refund) => {
    await send(checkoutCompleted);
    const paid = await storedOrder();

    await send(refund);

    expect(await storedOrder()).toEqual(paid);
    expect(await billing()).toEqual({ owned: [PRODUCT], access: [PRODUCT] });
  });

  it("leaves a subscription order alone", async () => {
    const recurring = { type: "recurring" };
    await send({
      ...checkoutCompleted,
      object: { ...checkoutCompleted.object, order: orderPayload(recurring) },
    });
    const paid = await storedOrder();
    expect(paid?.type).toBe("recurring");

    await send(refundCreated({ order: recurring }));
    expect(await storedOrder()).toEqual(paid);

    await send(refundCreated({ refund: { order: ORDER } }));
    expect(await storedOrder()).toEqual(paid);
  });

  it("accepts a refund for an unknown order without a customer", async () => {
    await send(
      refundCreated({
        refund: { customer: undefined },
        order: { customer: null },
      }),
    );

    expect(await storedOrder()).toBeNull();
  });

  it("accepts a refund for an unknown order named by id only", async () => {
    await send(refundCreated({ refund: { order: ORDER } }));

    expect(await storedOrder()).toBeNull();
  });
});
