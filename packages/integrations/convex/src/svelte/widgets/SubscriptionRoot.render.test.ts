// @vitest-environment jsdom
import { flushSync, mount, tick, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConvexError } from "convex/values";
import SubscriptionRootScope from "./SubscriptionRootScope.test.svelte";
import { pendingCheckout } from "../../core/pendingCheckout.js";
import {
  CREEM_CONVEX_CONTEXT_KEY,
  type CreemConvexContextValue,
} from "../creemConvexContext.js";
import type { ConnectedBillingModel } from "./types.js";
import {
  billingApi,
  billingCatalog,
  billingModel,
} from "../../core/subscriptionRoot.test.fixtures.js";

// jsdom has no `CSS.escape`, which Ark's radio group uses to find its inputs,
// and no `matchMedia`, which the checkout reads for Creem's theme.
globalThis.CSS ??= { escape: (value: string) => value } as typeof CSS;
window.matchMedia ??= (() => ({
  matches: false,
})) as unknown as typeof matchMedia;

const convex = vi.hoisted(() => {
  const state = {
    model: null as unknown,
    error: undefined as Error | undefined,
    queryArgs: [] as unknown[],
  };
  const action = vi.fn();
  const mutation = vi.fn();
  return { state, action, mutation, client: { action, mutation } };
});

vi.mock("convex-svelte", () => ({
  useQuery: (_ref: unknown, args: () => unknown) => {
    convex.state.queryArgs.push(args());
    return { data: convex.state.model, error: convex.state.error };
  },
  useConvexClient: () => convex.client,
}));

let component: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;

beforeEach(() => {
  convex.action.mockReset();
  convex.mutation.mockReset();
  convex.state.queryArgs = [];
  convex.state.error = undefined;
  pendingCheckout.clear();
});

afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  target?.remove();
  // Portalled dialogs can outlive their root in jsdom.
  document.body.replaceChildren();
});

let setEntityId: (next: string | undefined) => void = () => {};

const show = (
  model: ConnectedBillingModel | null,
  { entityId, ...props }: Record<string, unknown> = {},
) => {
  convex.state.model = model;
  target = document.createElement("div");
  document.body.append(target);
  const provider: CreemConvexContextValue = { api: billingApi };
  component = mount(SubscriptionRootScope, {
    target,
    props: {
      rootProps: {
        catalog: billingCatalog,
        plans: ["team", "business"],
        showUnitPicker: true,
        ...props,
      },
      entityId: entityId as string | undefined,
      expose: (setter: (next: string | undefined) => void) =>
        (setEntityId = setter),
    },
    context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
  });
  flushSync();
};

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  flushSync();
};

const offered = (label: string) =>
  [...target.querySelectorAll("button")].some(
    (button) => button.textContent?.trim() === label && !button.disabled,
  );

describe("<Subscription.Root entityId> (Svelte)", () => {
  it("offers plan change, cancel and unit update without entityId", () => {
    show(billingModel());
    expect(offered("Switch plan")).toBe(true);
    expect(offered("Cancel subscription")).toBe(true);
    expect(offered("Change units")).toBe(true);
  });

  it("offers no plan change, cancel or unit update for a named entity", () => {
    show(billingModel(), { entityId: "org_2" });
    expect(convex.state.queryArgs).toContainEqual({ entityId: "org_2" });
    expect(offered("Switch plan")).toBe(false);
    expect(offered("Cancel subscription")).toBe(false);
    expect(offered("Change units")).toBe(false);
  });

  it("offers resume without entityId and not for a named entity", async () => {
    show(billingModel({ cancelAtPeriodEnd: true }));
    expect(offered("Undo cancellation")).toBe(true);
    await unmount(component!);
    target.remove();

    show(billingModel({ cancelAtPeriodEnd: true }), { entityId: "org_2" });
    expect(offered("Undo cancellation")).toBe(false);
  });

  it('checks out the chosen plan with the root\'s units in layout="choice"', async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    show(billingModel(), { entityId: "org_2", layout: "choice", units: 4 });
    target.querySelector<HTMLButtonElement>('[data-part="checkout"]')!.click();
    await tick();
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({
        productId: "prod_business_m",
        entityId: "org_2",
        units: 4,
      }),
    );
  });
});

// Dialogs render in a portal, outside the target.
const button = (label: string) =>
  [...document.body.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
// A closed Ark dialog can stay mounted; its content then reads "closed".
const dialogOpen = (label: string) =>
  button(label)
    ?.closest('[data-part="content"]')
    ?.getAttribute("data-state") === "open";

describe("<Subscription.Root> when entityId changes (Svelte)", () => {
  it("sends no cancellation from a dialog opened for the default entity", async () => {
    show(billingModel());
    button("Cancel subscription")!.click();
    await settle();
    expect(dialogOpen("Yes, cancel")).toBe(true);

    setEntityId("org_2");
    await settle();
    button("Yes, cancel")?.click();
    await settle();
    expect(dialogOpen("Yes, cancel")).toBe(false);
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("sends no plan switch from a dialog opened for the default entity", async () => {
    show(billingModel());
    button("Switch plan")!.click();
    await settle();
    expect(dialogOpen("Confirm switch")).toBe(true);

    setEntityId("org_2");
    await settle();
    button("Confirm switch")?.click();
    await settle();
    expect(dialogOpen("Confirm switch")).toBe(false);
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("checks out for the entity chosen, even when the root changes during the guard", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    let release: (proceed: boolean) => void = () => {};
    const onBeforeCheckout = vi.fn(
      () => new Promise<boolean>((resolve) => (release = resolve)),
    );
    show(billingModel(), {
      entityId: "org_2",
      layout: "choice",
      onBeforeCheckout,
    });
    target.querySelector<HTMLButtonElement>('[data-part="checkout"]')!.click();
    await settle();
    expect(onBeforeCheckout).toHaveBeenCalledWith({
      productId: "prod_business_m",
      units: undefined,
      entityId: "org_2",
    });

    setEntityId("org_3");
    await settle();
    release(true);
    await settle();
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ entityId: "org_2" }),
    );
  });

  it("resumes a saved checkout only in a root for the same entity", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m" });
    show(billingModel({ subscribed: false }), { entityId: "org_2" });
    await settle();
    expect(convex.action).not.toHaveBeenCalled();
    expect(pendingCheckout.peek()).toEqual({ productId: "prod_business_m" });
  });

  it("resumes a saved checkout for its named entity", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m", entityId: "org_2" });
    show(billingModel({ subscribed: false }), { entityId: "org_2" });
    await settle();
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({
        productId: "prod_business_m",
        entityId: "org_2",
      }),
    );
    expect(pendingCheckout.peek()).toBeNull();
  });

  it("shows a throwing checkout guard as a failed checkout", async () => {
    show(billingModel(), {
      layout: "choice",
      onBeforeCheckout: () => {
        throw new Error("guard broke");
      },
    });
    const checkout = target.querySelector<HTMLButtonElement>(
      '[data-part="checkout"]',
    )!;
    checkout.click();
    await settle();
    expect(target.textContent).toContain("Checkout failed");
    expect(convex.action).not.toHaveBeenCalled();
    expect(checkout.disabled).toBe(false);
  });

  it("shows why the billing model failed instead of loading forever", () => {
    convex.state.error = new ConvexError(
      "The resolver did not resolve the requested billing entity",
    );
    show(null, { entityId: "org_2" });
    expect(target.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      "The resolver did not resolve the requested billing entity",
    );
    expect(target.textContent).not.toContain("Loading billing model");
  });
});
