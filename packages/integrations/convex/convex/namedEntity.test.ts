/// <reference types="vite/client" />
// The generated `uiModel` and `checkouts.create` for a widget that names a
// billing entity, called as registered Convex functions, so their argument
// validators run. The functions live in `namedEntity.fixture.ts`.
import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import component from "@creem_io/convex/test";
import schema from "./schema.js";
import { creem, moveDefaultEntity } from "./namedEntity.fixture.js";

const modules = import.meta.glob("./**/*.*s");

const ref = {
  uiModel: makeFunctionReference<"query">("namedEntity.fixture:uiModel"),
  checkoutsCreate: makeFunctionReference<"action">(
    "namedEntity.fixture:checkoutsCreate",
  ),
  defaultOnlyUiModel: makeFunctionReference<"query">(
    "namedEntity.fixture:defaultOnlyUiModel",
  ),
  defaultOnlyCheckoutsCreate: makeFunctionReference<"action">(
    "namedEntity.fixture:defaultOnlyCheckoutsCreate",
  ),
  customCheckout: makeFunctionReference<"action">(
    "namedEntity.fixture:customCheckout",
  ),
};

const caller = () => {
  const t = convexTest(schema, modules);
  component.register(t);
  return t.withIdentity({ subject: "user_1" });
};

afterEach(() => {
  moveDefaultEntity(undefined);
  vi.restoreAllMocks();
});

describe("generated functions for a named entity", () => {
  it("serves the model of the named entity", async () => {
    const model = await caller().query(ref.uiModel, { entityId: "org_2" });
    expect(model.snapshot?.entityId).toBe("org_2");

    const own = await caller().query(ref.uiModel, {});
    expect(own.snapshot?.entityId).toBe("user_1");
  });

  it("checks out for the named entity", async () => {
    const create = vi.fn().mockResolvedValue({ url: "https://creem.io/x" });
    vi.spyOn(creem, "checkouts", "get").mockReturnValue({
      create,
    } as never);
    await expect(
      caller().action(ref.checkoutsCreate, {
        productId: "prod_1",
        entityId: "org_2",
      }),
    ).resolves.toEqual({ url: "https://creem.io/x" });
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        productId: "prod_1",
        entityId: "org_2",
        userId: "user_1",
        email: "a@b.com",
      }),
    );
  });

  it("refuses an entity the resolver doesn't authorize", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      caller().query(ref.uiModel, { entityId: "org_9" }),
    ).rejects.toThrow("Not a billing admin");
  });

  it("refuses a named entity when the resolver returns the default one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const create = vi.fn();
    vi.spyOn(creem, "checkouts", "get").mockReturnValue({
      create,
    } as never);
    await expect(
      caller().query(ref.defaultOnlyUiModel, { entityId: "org_2" }),
    ).rejects.toThrow("requested billing entity");
    await expect(
      caller().action(ref.defaultOnlyCheckoutsCreate, {
        productId: "prod_1",
        entityId: "org_2",
      }),
    ).rejects.toThrow("requested billing entity");
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects entityId in a custom wrapper with checkoutCreateArgs only", async () => {
    await expect(
      caller().action(ref.customCheckout, {
        productId: "prod_1",
        entityId: "org_2",
      }),
    ).rejects.toThrow("entityId");
  });
});

const mutationRef = (name: string) =>
  makeFunctionReference<"mutation">(`namedEntity.fixture:${name}`);
const actionRef = (name: string) =>
  makeFunctionReference<"action">(`namedEntity.fixture:${name}`);

// The resolver's default moved to `org_9` after the widget showed `user_1`.
const ENTITY_CHANGED = "The billing entity changed, so nothing was sent";

describe("expectedEntityId on the generated functions", () => {
  it.each([
    { name: "checkoutsCreate", kind: "action", args: { productId: "prod_1" } },
    {
      name: "subscriptionsUpdate",
      kind: "mutation",
      args: { kind: "units", units: 2 },
    },
    { name: "subscriptionsCancel", kind: "mutation", args: {} },
    { name: "subscriptionsResume", kind: "mutation", args: {} },
    { name: "subscriptionsPause", kind: "mutation", args: {} },
    { name: "subscriptionsCancelScheduledUpdate", kind: "mutation", args: {} },
    { name: "plansActivate", kind: "mutation", args: { planId: "free" } },
    { name: "creditsGetBalance", kind: "action", args: {} },
  ])(
    "$name refuses a call when the resolver's entity isn't the one shown",
    async ({ name, kind, args }) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      moveDefaultEntity("org_9");
      const t = caller();
      const call = { ...args, expectedEntityId: "user_1" };
      await expect(
        kind === "action"
          ? t.action(actionRef(name), call)
          : t.mutation(mutationRef(name), call),
      ).rejects.toThrow(ENTITY_CHANGED);
    },
  );

  it("passes the shown entity on to the namespace checkout", async () => {
    const create = vi.fn().mockResolvedValue({ url: "https://creem.io/x" });
    vi.spyOn(creem, "checkouts", "get").mockReturnValue({ create } as never);
    await caller().action(ref.checkoutsCreate, {
      productId: "prod_1",
      expectedEntityId: "user_1",
    });
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        entityId: "user_1",
        expectedEntityId: "user_1",
      }),
    );
  });

  it("checks nothing without expectedEntityId, as before", async () => {
    moveDefaultEntity("org_9");
    await expect(
      caller().mutation(mutationRef("subscriptionsCancel"), {}),
    ).rejects.toThrow("Subscription not found");
  });

  it("serves a one-argument resolver whose entity is the one shown", async () => {
    await expect(
      caller().mutation(mutationRef("defaultOnlySubscriptionsCancel"), {
        expectedEntityId: "user_1",
      }),
    ).rejects.toThrow("Subscription not found");
  });

  it("refuses in a custom wrapper that spreads the shared validator's args", async () => {
    moveDefaultEntity("org_9");
    await expect(
      caller().mutation(mutationRef("customCancel"), {
        expectedEntityId: "user_1",
      }),
    ).rejects.toThrow(ENTITY_CHANGED);
  });
});
