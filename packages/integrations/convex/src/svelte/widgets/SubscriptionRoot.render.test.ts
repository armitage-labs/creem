// @vitest-environment jsdom
import { flushSync, mount, tick, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConvexError } from "convex/values";
import SubscriptionRootScope from "./SubscriptionRootScope.test.svelte";
import MixedRoots from "./MixedRoots.test.svelte";
import ProductRootGuard from "./ProductRootGuard.test.svelte";
import RootWithChild from "./RootWithChild.test.svelte";
import KnownItems from "./KnownItems.test.svelte";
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
// Nor `ResizeObserver`, which the group selector's indicator uses.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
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
  useQuery: (_ref: unknown, args: unknown) => {
    convex.state.queryArgs.push(typeof args === "function" ? args() : args);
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

let setProps: (next: Record<string, unknown>) => void = () => {};
const setEntityId = (entityId: string | undefined) => setProps({ entityId });

const show = (
  model: ConnectedBillingModel | null,
  props: Record<string, unknown> = {},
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
      expose: (setter: (next: Record<string, unknown>) => void) =>
        (setProps = setter),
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
    // Closed by the change itself, before anything is clicked.
    expect(dialogOpen("Yes, cancel")).toBe(false);
    button("Yes, cancel")?.click();
    await settle();
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("sends no plan switch from a dialog opened for the default entity", async () => {
    show(billingModel());
    button("Switch plan")!.click();
    await settle();
    expect(dialogOpen("Confirm switch")).toBe(true);

    setEntityId("org_2");
    await settle();
    // Closed by the change itself, before anything is clicked.
    expect(dialogOpen("Confirm switch")).toBe(false);
    button("Confirm switch")?.click();
    await settle();
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("sends no checkout started for one entity once the root bills another", async () => {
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
      expectedEntityId: "user_1",
    });

    setEntityId("org_3");
    await settle();
    release(true);
    await settle();
    expect(convex.action).not.toHaveBeenCalled();
    expect(target.textContent).toContain(
      "The billing entity changed, so nothing was sent",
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

describe("<Subscription.Root> when a permission is revoked (Svelte)", () => {
  it("sends no cancellation once cancelling isn't allowed", async () => {
    show(billingModel());
    button("Cancel subscription")!.click();
    await settle();
    setProps({ permissions: { canCancelSubscription: false } });
    await settle();
    button("Yes, cancel")?.click();
    await settle();
    expect(convex.mutation).not.toHaveBeenCalled();
    expect(dialogOpen("Yes, cancel")).toBe(false);
  });

  it("sends no plan switch once switching isn't allowed", async () => {
    show(billingModel());
    button("Switch plan")!.click();
    await settle();
    setProps({ permissions: { canChangeSubscription: false } });
    await settle();
    button("Confirm switch")?.click();
    await settle();
    expect(convex.mutation).not.toHaveBeenCalled();
    expect(dialogOpen("Confirm switch")).toBe(false);
  });

  it("sends no unit update once updating units isn't allowed", async () => {
    show(billingModel());
    button("Change units")!.click();
    await settle();
    document.body
      .querySelector<HTMLButtonElement>('[aria-label="Increase value"]')!
      .click();
    await settle();
    button("Update")!.click();
    await settle();
    expect(dialogOpen("Confirm update")).toBe(true);

    setProps({ permissions: { canUpdateUnits: false } });
    await settle();
    button("Confirm update")?.click();
    await settle();
    expect(convex.mutation).not.toHaveBeenCalled();
    expect(dialogOpen("Confirm update")).toBe(false);
  });
});

describe("<Subscription.Root> app-plan activation (Svelte)", () => {
  it("activates nothing when the root names an entity while the guard awaits", async () => {
    let release: (proceed: boolean) => void = () => {};
    const onBeforePlanActivation = vi.fn(
      () => new Promise<boolean>((resolve) => (release = resolve)),
    );
    show(billingModel({ subscribed: false }), {
      plans: ["no-card-trial", "business"],
      onBeforePlanActivation,
    });
    button("Start trial")!.click();
    await settle();
    expect(onBeforePlanActivation).toHaveBeenCalledWith({
      planId: "no-card-trial",
    });

    setEntityId("org_2");
    await settle();
    release(true);
    await settle();
    expect(convex.mutation).not.toHaveBeenCalled();
  });
});

describe('<Subscription.Root layout="choice"> (Svelte)', () => {
  it("opens on a cycle it can sell, not on a trial's", () => {
    show(billingModel({ subscribed: false }), {
      plans: ["trial", "annual"],
      layout: "choice",
      defaultCycle: "every-month",
    });
    const radios = [
      ...target.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    ];
    expect(radios.map((radio) => radio.value)).toEqual(["annual"]);
    expect(radios[0].checked).toBe(true);
  });

  it("opens on the cycle left to buy when the others are subscribed", () => {
    show(billingModel({ alsoSubscribedTo: "prod_business_m" }), {
      plans: ["team", "business", "annual"],
      layout: "choice",
      intervalSelector: "hidden",
    });
    const radios = [
      ...target.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    ];
    expect(radios.map((radio) => radio.value)).toEqual(["annual"]);
    expect(radios[0].checked).toBe(true);
    expect(
      target.querySelector<HTMLButtonElement>('[data-part="checkout"]')!
        .disabled,
    ).toBe(false);
  });

  it("sells none of several subscribed plans again", () => {
    show(billingModel({ alsoSubscribedTo: "prod_business_m" }), {
      layout: "choice",
    });
    const radios = [
      ...target.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    ];
    expect(radios.map((radio) => radio.disabled)).toEqual([true, true]);
    expect(
      target.querySelector<HTMLButtonElement>('[data-part="checkout"]')!
        .disabled,
    ).toBe(true);
  });
});

describe("<Product.Root> next to a named <Subscription.Root> (Svelte)", () => {
  it("leaves a named intent for the subscription root that bills it", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    convex.state.model = billingModel({ subscribed: false });
    pendingCheckout.save({ productId: "prod_business_m", entityId: "org_2" });
    target = document.createElement("div");
    document.body.append(target);
    const provider: CreemConvexContextValue = { api: billingApi };
    component = mount(MixedRoots, {
      target,
      props: { catalog: billingCatalog },
      context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
    });
    flushSync();
    await settle();
    expect(convex.action).toHaveBeenCalledTimes(1);
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({
        productId: "prod_business_m",
        entityId: "org_2",
      }),
    );
  });

  it("shows a throwing checkout guard in Product.Root as a failed checkout", async () => {
    convex.state.model = billingModel({ subscribed: false });
    target = document.createElement("div");
    document.body.append(target);
    const provider: CreemConvexContextValue = { api: billingApi };
    component = mount(ProductRootGuard, {
      target,
      context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
    });
    flushSync();
    [...target.querySelectorAll("button")]
      .find((candidate) => !candidate.disabled)!
      .click();
    await settle();
    expect(target.textContent).toContain("Checkout failed");
    expect(convex.action).not.toHaveBeenCalled();
  });

  it("sends nothing from a standalone Product.Root checkout that unmounted while its guard waited", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    let release: (proceed: boolean) => void = () => {};
    convex.state.model = billingModel({ subscribed: false });
    target = document.createElement("div");
    document.body.append(target);
    const provider: CreemConvexContextValue = { api: billingApi };
    component = mount(ProductRootGuard, {
      target,
      props: {
        onBeforeCheckout: () =>
          new Promise<boolean>((resolve) => (release = resolve)),
      },
      context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
    });
    flushSync();
    [...target.querySelectorAll("button")]
      .find((candidate) => !candidate.disabled)!
      .click();
    await settle();
    await unmount(component);
    component = undefined;
    release(true);
    await settle();
    expect(convex.action).not.toHaveBeenCalled();
  });
});

describe("a saved Product.Root checkout (Svelte)", () => {
  const showProductRoot = (onBeforeCheckout: () => unknown) => {
    convex.state.model = billingModel({ subscribed: false });
    target = document.createElement("div");
    document.body.append(target);
    const provider: CreemConvexContextValue = { api: billingApi };
    component = mount(ProductRootGuard, {
      target,
      props: { onBeforeCheckout },
      context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
    });
    flushSync();
  };

  it("is left for the replacement when a Product.Root unmounts while its guard waits", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m" });
    let release: (proceed: boolean) => void = () => {};
    showProductRoot(
      () => new Promise<boolean>((resolve) => (release = resolve)),
    );
    await settle();
    await unmount(component!);
    target.remove();
    showProductRoot(() => true);
    await settle();
    release(true);
    await settle();
    expect(convex.action).toHaveBeenCalledTimes(1);
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ productId: "prod_business_m" }),
    );
    expect(pendingCheckout.peek()).toBeNull();
  });

  it("is used when the guard declines it", async () => {
    pendingCheckout.save({ productId: "prod_business_m" });
    showProductRoot(() => false);
    await settle();
    expect(convex.action).not.toHaveBeenCalled();
    expect(pendingCheckout.peek()).toBeNull();
  });
});

describe("a saved Subscription.Root checkout (Svelte)", () => {
  it("is left for the replacement when the root unmounts while its guard waits", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m" });
    let release: (proceed: boolean) => void = () => {};
    show(billingModel({ subscribed: false }), {
      layout: "choice",
      onBeforeCheckout: () =>
        new Promise<boolean>((resolve) => (release = resolve)),
    });
    await settle();
    await unmount(component!);
    target.remove();
    show(billingModel({ subscribed: false }), {
      layout: "choice",
      onBeforeCheckout: () => true,
    });
    await settle();
    release(true);
    await settle();
    expect(convex.action).toHaveBeenCalledTimes(1);
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ productId: "prod_business_m" }),
    );
    expect(pendingCheckout.peek()).toBeNull();
  });

  it("is used when the guard declines it", async () => {
    pendingCheckout.save({ productId: "prod_business_m" });
    show(billingModel({ subscribed: false }), {
      layout: "choice",
      onBeforeCheckout: () => false,
    });
    await settle();
    expect(convex.action).not.toHaveBeenCalled();
    expect(pendingCheckout.peek()).toBeNull();
  });
});

describe("<Subscription.Root> billing gate (Svelte)", () => {
  // Each action starts for the default entity, the root then names one, and
  // the action is finished: no billing call may go out.
  let release: ((proceed: boolean) => void) | undefined;
  const hold = () => new Promise<boolean>((resolve) => (release = resolve));
  // Each start leaves its action pending: a guard waiting or a dialog open.
  const held = () => expect(release).toBeDefined();
  const click = async (label: string) => {
    button(label)?.click();
    await settle();
  };

  const actions: {
    name: string;
    model: ConnectedBillingModel;
    props?: Record<string, unknown>;
    start: () => Promise<void>;
    /** Asserts the action is pending before the root changes. */
    ready: () => void;
    finish: () => Promise<void>;
  }[] = [
    {
      name: "checkout",
      ready: held,
      model: billingModel(),
      props: { layout: "choice", onBeforeCheckout: hold },
      start: async () => {
        target
          .querySelector<HTMLButtonElement>('[data-part="checkout"]')!
          .click();
        await settle();
      },
      finish: async () => {
        release!(true);
        await settle();
      },
    },
    {
      name: "plan switch",
      ready: held,
      model: billingModel(),
      props: { onBeforePlanChange: hold },
      start: () => click("Switch plan"),
      finish: async () => {
        release!(true);
        await settle();
        await click("Confirm switch");
      },
    },
    {
      name: "cancel",
      ready: () => expect(dialogOpen("Yes, cancel")).toBe(true),
      model: billingModel(),
      start: () => click("Cancel subscription"),
      finish: () => click("Yes, cancel"),
    },
    {
      name: "unit update",
      ready: () => expect(dialogOpen("Confirm update")).toBe(true),
      model: billingModel(),
      start: async () => {
        await click("Change units");
        document.body
          .querySelector<HTMLButtonElement>('[aria-label="Increase value"]')!
          .click();
        await settle();
        await click("Update");
      },
      finish: () => click("Confirm update"),
    },
    {
      name: "resume",
      ready: () => expect(button("Undo cancellation")).toBeDefined(),
      model: billingModel({ cancelAtPeriodEnd: true }),
      start: async () => {},
      finish: () => click("Undo cancellation"),
    },
    {
      name: "undo a scheduled change",
      ready: () => expect(button("Undo change")).toBeDefined(),
      model: billingModel({ scheduledUpdate: true }),
      start: async () => {},
      finish: () => click("Undo change"),
    },
    {
      name: "app-plan activation",
      ready: held,
      model: billingModel({ subscribed: false }),
      props: {
        plans: ["no-card-trial", "business"],
        onBeforePlanActivation: hold,
      },
      start: () => click("Start trial"),
      finish: async () => {
        release!(true);
        await settle();
      },
    },
  ];

  it.each(actions)(
    "sends no $name started for the default entity",
    async ({ model, props = {}, start, ready, finish }) => {
      release = undefined;
      convex.action.mockReturnValue(new Promise(() => {}));
      show(model, props);
      await start();
      ready();
      setEntityId("org_2");
      await settle();
      await finish();
      expect(convex.mutation).not.toHaveBeenCalled();
      expect(convex.action).not.toHaveBeenCalled();
    },
  );

  const showWithChild = (
    child: "banner" | "product" | "billingEmail" | "credits" | "portal",
    rootProps: Record<string, unknown>,
    onBeforeCheckout?: () => Promise<boolean>,
  ) => {
    target = document.createElement("div");
    document.body.append(target);
    const provider: CreemConvexContextValue = { api: billingApi };
    component = mount(RootWithChild, {
      target,
      props: {
        rootProps: { catalog: billingCatalog, plans: ["team"], ...rootProps },
        child,
        onBeforeCheckout,
        expose: (setter: (next: Record<string, unknown>) => void) =>
          (setProps = setter),
      },
      context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
    });
    flushSync();
  };

  // Each widget reads or changes the default entity's billing; `shows` is
  // text it renders, and `calls` the action it sends on mount, if any.
  const widgets: {
    name: string;
    child: "banner" | "product" | "billingEmail" | "credits" | "portal";
    shows: string;
    calls?: string;
  }[] = [
    { name: "Product.Root", child: "product", shows: "Business" },
    {
      name: "BillingEmail.Root",
      child: "billingEmail",
      shows: "Billing email",
      calls: "customersBillingEmail",
    },
    {
      name: "Credits.Root",
      child: "credits",
      shows: "Credit Balance",
      calls: "creditsGetBalance",
    },
    { name: "BillingPortal", child: "portal", shows: "Manage billing" },
    {
      name: "a composed ScheduledChangeBanner",
      child: "banner",
      shows: "Cancellation scheduled",
    },
  ];

  it.each(widgets)(
    "renders no $name and makes no call in a named root",
    async ({ child, shows }) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      convex.action.mockReturnValue(new Promise(() => {}));
      convex.state.model = billingModel({ subscribed: false });
      showWithChild(child, { entityId: "org_2" });
      await settle();
      expect(target.textContent).not.toContain(shows);
      // The root's own model query is the only query, for the named entity.
      for (const args of convex.state.queryArgs) {
        expect(args).toEqual({ entityId: "org_2" });
      }
      expect(convex.action).not.toHaveBeenCalled();
      expect(convex.mutation).not.toHaveBeenCalled();
    },
  );

  it.each(widgets)(
    "renders $name as before in a default root",
    async ({ child, shows, calls }) => {
      convex.action.mockReturnValue(new Promise(() => {}));
      convex.state.model = billingModel({ subscribed: false });
      showWithChild(child, {});
      await settle();
      expect(target.textContent).toContain(shows);
      if (calls) {
        expect(convex.action).toHaveBeenCalledWith(calls, expect.anything());
      }
    },
  );

  it("lets a banner composed in a default root resume through its gate", async () => {
    convex.state.model = billingModel();
    showWithChild("banner", {});
    await click("Undo cancellation");
    expect(convex.mutation).toHaveBeenCalledWith("subscriptionsResume", {
      expectedEntityId: "user_1",
    });
  });

  it("offers no resume from a banner composed in a named root", async () => {
    convex.state.model = billingModel();
    showWithChild("banner", { entityId: "org_2" });
    expect(button("Undo cancellation")).toBeUndefined();
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("sends no default checkout from Product.Root once its root names an entity", async () => {
    release = undefined;
    convex.action.mockReturnValue(new Promise(() => {}));
    convex.state.model = billingModel({ subscribed: false });
    showWithChild("product", {}, hold);
    [...target.querySelectorAll("button")]
      .find((candidate) => !candidate.disabled)!
      .click();
    await settle();
    held();
    setEntityId("org_2");
    await settle();
    release!(true);
    await settle();
    expect(convex.action).not.toHaveBeenCalled();
  });
});

describe("expectedEntityId from a default root (Svelte)", () => {
  // The client half of `expectedEntityId`: every billing call carries the
  // entity the widget showed (`convex/namedEntity.test.ts` has the server half).
  const choiceCheckout = async () => {
    target.querySelector<HTMLButtonElement>('[data-part="checkout"]')!.click();
    await settle();
  };
  const click = async (label: string) => {
    button(label)?.click();
    await settle();
  };

  it("sends the shown entity with a checkout", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    show(billingModel(), { layout: "choice" });
    await choiceCheckout();
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ expectedEntityId: "user_1" }),
    );
  });

  it("keeps the entity shown at the click while a guard waits", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    let release: (proceed: boolean) => void = () => {};
    const onBeforeCheckout = () =>
      new Promise<boolean>((resolve) => (release = resolve));
    show(billingModel(), { layout: "choice", onBeforeCheckout });
    await choiceCheckout();
    // The resolver's default moved to another entity meanwhile.
    convex.state.model = billingModel({ entityId: "user_9" });
    setProps({ plans: ["team", "business"] });
    await settle();
    release(true);
    await settle();
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ expectedEntityId: "user_1" }),
    );
  });

  it.each([
    {
      name: "cancel",
      model: billingModel(),
      steps: async () => {
        await click("Cancel subscription");
        await click("Yes, cancel");
      },
      ref: "subscriptionsCancel",
    },
    {
      name: "plan switch",
      model: billingModel(),
      steps: async () => {
        await click("Switch plan");
        await click("Confirm switch");
      },
      ref: "subscriptionsUpdate",
    },
    {
      name: "resume",
      model: billingModel({ cancelAtPeriodEnd: true }),
      steps: () => click("Undo cancellation"),
      ref: "subscriptionsResume",
    },
    {
      name: "undo a scheduled change",
      model: billingModel({ scheduledUpdate: true }),
      steps: () => click("Undo change"),
      ref: "subscriptionsCancelScheduledUpdate",
    },
  ])("sends the shown entity with $name", async ({ model, steps, ref }) => {
    convex.mutation.mockResolvedValue(null);
    show(model);
    await steps();
    expect(convex.mutation).toHaveBeenCalledWith(
      ref,
      expect.objectContaining({ expectedEntityId: "user_1" }),
      expect.anything(),
    );
  });

  it("sends the shown entity with an app-plan activation", async () => {
    convex.mutation.mockResolvedValue(null);
    show(billingModel({ subscribed: false }), {
      plans: ["no-card-trial", "business"],
    });
    await click("Start trial");
    expect(convex.mutation).toHaveBeenCalledWith("plansActivate", {
      planId: "no-card-trial",
      expectedEntityId: "user_1",
    });
  });
});

describe("the known items (Svelte)", () => {
  const showKnown = (mode: "nestedDefaultRoot" | "creditsAcrossNamed") => {
    target = document.createElement("div");
    document.body.append(target);
    const provider: CreemConvexContextValue = { api: billingApi };
    component = mount(KnownItems, {
      target,
      props: { catalog: billingCatalog, mode },
      context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
    });
    flushSync();
  };

  it("renders no default root nested in a named one, and loads nothing for it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    convex.state.model = billingModel();
    showKnown("nestedDefaultRoot");
    await settle();
    for (const args of convex.state.queryArgs) {
      expect(args).toEqual({ entityId: "org_2" });
    }
  });

  it("refreshes credits for the entity whose balance it shows, also from inside a named root", async () => {
    convex.action.mockResolvedValue({ balance: "5", entityId: "user_1" });
    convex.state.model = billingModel();
    showKnown("creditsAcrossNamed");
    await settle();
    expect(convex.action).toHaveBeenLastCalledWith("creditsGetBalance", {});
    [...target.querySelectorAll("button")]
      .find((candidate) => !candidate.disabled)!
      .click();
    await settle();
    expect(convex.action).toHaveBeenLastCalledWith("creditsGetBalance", {
      expectedEntityId: "user_1",
    });
  });

  it("sends nothing from a checkout whose root unmounted while its guard waited", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    let release: (proceed: boolean) => void = () => {};
    const onBeforeCheckout = () =>
      new Promise<boolean>((resolve) => (release = resolve));
    show(billingModel(), { layout: "choice", onBeforeCheckout });
    target.querySelector<HTMLButtonElement>('[data-part="checkout"]')!.click();
    await settle();
    await unmount(component!);
    component = undefined;
    release(true);
    await settle();
    expect(convex.action).not.toHaveBeenCalled();
  });

  it("resumes a saved choice checkout next to an active subscription", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m" });
    show(billingModel(), { layout: "choice" });
    await settle();
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ productId: "prod_business_m" }),
    );
  });

  it("clamps a group change to the cycles the choice can sell", async () => {
    const onCycleChange = vi.fn();
    show(
      billingModel({ subscribed: false, alsoSubscribedTo: "prod_business_m" }),
      {
        plans: undefined,
        groups: [
          { value: "monthly", label: "Team plans", plans: ["team"] },
          {
            value: "annual",
            label: "Annual plans",
            plans: ["business", "annual"],
          },
        ],
        defaultCycle: "every-month",
        onCycleChange,
        layout: "choice",
      },
    );
    [...target.querySelectorAll("label")]
      .find((label) => label.textContent?.includes("Annual plans"))!
      .click();
    await settle();
    const radios = [
      ...target.querySelectorAll<HTMLInputElement>(
        '[data-scope="radio-group"] input[type="radio"]',
      ),
    ];
    expect(radios.map((radio) => radio.value)).toEqual(["annual"]);
    expect(radios[0].checked).toBe(true);
    // The controlled cycle follows, not only the cycle the choice derives.
    expect(onCycleChange).toHaveBeenCalledWith("every-year");
  });
});

describe("saved intents and credits after the entity changed (Svelte)", () => {
  it("resumes a saved checkout for the entity shown when it was saved", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({
      productId: "prod_business_m",
      expectedEntityId: "user_A",
    });
    show(billingModel({ subscribed: false, entityId: "user_B" }), {
      plans: ["business"],
    });
    await settle();
    // The server refuses it, since the resolver now bills `user_B`.
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ expectedEntityId: "user_A" }),
    );
  });

  it("drops a saved choice checkout of a tier subscribed at another cycle", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_pro_y" });
    show(billingModel({ subscribed: false, alsoSubscribedTo: "prod_pro_m" }), {
      plans: ["pro", "business"],
      layout: "choice",
    });
    await settle();
    expect(convex.action).not.toHaveBeenCalled();
  });

  it("refreshes credits for the current entity after an entity-changed refusal", async () => {
    convex.action.mockResolvedValueOnce({ balance: "5", entityId: "user_1" });
    convex.state.model = billingModel();
    target = document.createElement("div");
    document.body.append(target);
    const provider: CreemConvexContextValue = { api: billingApi };
    component = mount(KnownItems, {
      target,
      props: { catalog: billingCatalog, mode: "creditsAcrossNamed" },
      context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
    });
    flushSync();
    await settle();
    const refresh = async () => {
      [...target.querySelectorAll("button")]
        .find((candidate) => !candidate.disabled)!
        .click();
      await settle();
    };
    convex.action.mockRejectedValueOnce(
      new ConvexError({
        code: "entity-changed",
        message: "The billing entity changed, so nothing was sent",
      }),
    );
    await refresh();
    convex.action.mockResolvedValueOnce({ balance: "9", entityId: "user_2" });
    await refresh();
    expect(convex.action).toHaveBeenLastCalledWith("creditsGetBalance", {});
  });
});
