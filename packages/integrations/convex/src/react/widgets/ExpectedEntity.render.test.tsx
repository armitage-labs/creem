// @vitest-environment jsdom
// The client half of `expectedEntityId`: every billing call carries the entity
// the widget showed when the person acted, so the server can refuse a call
// that would bill another one (`convex/namedEntity.test.ts` has that half).
import {
  act,
  StrictMode,
  useEffect,
  useLayoutEffect,
  type ReactNode,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreemConvexProvider } from "../CreemConvexProvider.js";
import { Credits, Product, Subscription } from "./index.js";
import { useSubscriptionItem } from "./subscriptionItemContext.js";
import { pendingCheckout } from "../../core/pendingCheckout.js";
import type { ConnectedBillingModel } from "./types.js";
import { ConvexError } from "convex/values";
import {
  billingApi,
  billingCatalog,
  billingModel,
} from "../../core/subscriptionRoot.test.fixtures.js";

// jsdom has no `CSS.escape`, which Ark's radio groups use, and no
// `matchMedia`, which the checkout reads for Creem's theme.
globalThis.CSS ??= { escape: (value: string) => value } as typeof CSS;
window.matchMedia ??= (() => ({
  matches: false,
})) as unknown as typeof matchMedia;
// Nor `ResizeObserver`, which the group selector's indicator uses.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const convex = vi.hoisted(() => {
  const state = { model: null as unknown };
  const action = vi.fn();
  const mutation = vi.fn();
  const useQuery = vi.fn((_ref: unknown, _args: unknown) => state.model);
  return { state, action, mutation, useQuery, client: { action, mutation } };
});

vi.mock("convex/react", () => ({
  useQuery: convex.useQuery,
  useConvex: () => convex.client,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  convex.action.mockReset().mockReturnValue(new Promise(() => {}));
  convex.mutation.mockReset().mockResolvedValue(null);
  convex.useQuery.mockClear();
  pendingCheckout.clear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const render = async (model: ConnectedBillingModel, node: ReactNode) => {
  convex.state.model = model;
  await act(async () => {
    root.render(
      <CreemConvexProvider api={billingApi}>{node}</CreemConvexProvider>,
    );
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};

const button = (label: string) =>
  [...document.body.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label,
  );
const click = (label: string) => act(async () => button(label)?.click());
const choiceCheckout = () =>
  act(async () =>
    container
      .querySelector<HTMLButtonElement>('[data-part="checkout"]')!
      .click(),
  );

describe("expectedEntityId from a default root (React)", () => {
  const rootWith = (props: object = {}) => (
    <Subscription.Root
      catalog={billingCatalog}
      plans={["team", "business"]}
      showUnitPicker
      {...props}
    />
  );

  it("sends the shown entity with a checkout", async () => {
    await render(billingModel(), rootWith({ layout: "choice" }));
    await choiceCheckout();
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ expectedEntityId: "user_1" }),
    );
  });

  it("keeps the entity shown at the click while a guard waits", async () => {
    let release: (proceed: boolean) => void = () => {};
    const onBeforeCheckout = () =>
      new Promise<boolean>((resolve) => (release = resolve));
    await render(
      billingModel(),
      rootWith({ layout: "choice", onBeforeCheckout }),
    );
    await choiceCheckout();
    // The resolver's default moved to another entity meanwhile.
    await render(
      billingModel({ entityId: "user_9" }),
      rootWith({ layout: "choice", onBeforeCheckout }),
    );
    await act(async () => release(true));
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
    await render(model, rootWith());
    await steps();
    expect(convex.mutation).toHaveBeenCalledWith(
      ref,
      expect.objectContaining({ expectedEntityId: "user_1" }),
      expect.anything(),
    );
  });

  it("sends the shown entity with an app-plan activation", async () => {
    await render(
      billingModel({ subscribed: false }),
      rootWith({ plans: ["no-card-trial", "business"] }),
    );
    await click("Start trial");
    expect(convex.mutation).toHaveBeenCalledWith("plansActivate", {
      planId: "no-card-trial",
      expectedEntityId: "user_1",
    });
  });

  it("sends the shown entity with a Product.Root checkout", async () => {
    await render(
      billingModel({ subscribed: false }),
      <Product.Root>
        <Product.Item productId="prod_business_m" type="one-time" />
      </Product.Root>,
    );
    await act(async () =>
      [...container.querySelectorAll("button")]
        .find((candidate) => !candidate.disabled)!
        .click(),
    );
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ expectedEntityId: "user_1" }),
    );
  });
});

describe("the known items (React)", () => {
  it("renders no default root nested in a named one, and loads nothing for it", async () => {
    await render(
      billingModel(),
      <Subscription.Root
        catalog={billingCatalog}
        plans={["team"]}
        entityId="org_2"
      >
        <Subscription.Root catalog={billingCatalog} plans={["business"]} />
      </Subscription.Root>,
    );
    for (const [, args] of convex.useQuery.mock.calls) {
      expect(args).toEqual({ entityId: "org_2" });
    }
  });

  it("sends nothing from a checkout whose root unmounted while its guard waited", async () => {
    let release: (proceed: boolean) => void = () => {};
    const onBeforeCheckout = () =>
      new Promise<boolean>((resolve) => (release = resolve));
    await render(
      billingModel(),
      <Subscription.Root
        catalog={billingCatalog}
        plans={["team", "business"]}
        layout="choice"
        onBeforeCheckout={onBeforeCheckout}
      />,
    );
    await choiceCheckout();
    await render(
      billingModel({ entityId: "org_2" }),
      <Subscription.Root
        key="named"
        catalog={billingCatalog}
        plans={["team"]}
        entityId="org_2"
      />,
    );
    await act(async () => release(true));
    expect(convex.action).not.toHaveBeenCalled();
  });

  it("sends nothing from a standalone Product.Root checkout that unmounted while its guard waited", async () => {
    let release: (proceed: boolean) => void = () => {};
    const onBeforeCheckout = () =>
      new Promise<boolean>((resolve) => (release = resolve));
    await render(
      billingModel({ subscribed: false }),
      <Product.Root onBeforeCheckout={onBeforeCheckout}>
        <Product.Item productId="prod_business_m" type="one-time" />
      </Product.Root>,
    );
    await act(async () =>
      [...container.querySelectorAll("button")]
        .find((candidate) => !candidate.disabled)!
        .click(),
    );
    await render(billingModel({ subscribed: false }), null);
    await act(async () => release(true));
    expect(convex.action).not.toHaveBeenCalled();
  });

  it("sends nothing from a Product.Root checkout whose guard resolves while its replacement commits", async () => {
    let guardStarted = false;
    let release: (proceed: boolean) => void = () => {};
    const onBeforeCheckout = () => {
      guardStarted = true;
      return new Promise<boolean>((resolve) => (release = resolve));
    };
    await render(
      billingModel({ subscribed: false }),
      <Product.Root onBeforeCheckout={onBeforeCheckout}>
        <Product.Item productId="prod_business_m" type="one-time" />
      </Product.Root>,
    );
    await act(async () =>
      [...container.querySelectorAll("button")]
        .find((candidate) => !candidate.disabled)!
        .click(),
    );
    expect(guardStarted).toBe(true);
    // The guard resolves in the replacement's layout effect: after the old
    // widget left the DOM, before React runs the commit's passive cleanup.
    // Rendered outside `act`, which would flush that cleanup first: as in a
    // browser, the passive effects then run in a later task, after the
    // checkout's continuation. The count is read once the replacement's own
    // passive effect ran, so the commit is complete.
    let layoutRan = false;
    let committed: () => void = () => {};
    const passiveRan = new Promise<void>((resolve) => (committed = resolve));
    const Replacement = () => {
      useLayoutEffect(() => {
        layoutRan = true;
        release(true);
      }, []);
      useEffect(() => committed(), []);
      return null;
    };
    const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    environment.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      root.render(
        <CreemConvexProvider api={billingApi}>
          <Replacement />
        </CreemConvexProvider>,
      );
      await passiveRan;
    } finally {
      environment.IS_REACT_ACT_ENVIRONMENT = true;
    }
    expect(layoutRan).toBe(true);
    expect(convex.action).not.toHaveBeenCalled();
  });

  it("refreshes credits for the entity whose balance it shows, also from inside a named root", async () => {
    convex.action.mockResolvedValue({ balance: "5", entityId: "user_1" });
    await render(
      billingModel(),
      <Credits.Root>
        <Credits.Amount />
        <Subscription.Root
          catalog={billingCatalog}
          plans={["team"]}
          entityId="org_2"
        >
          <Credits.Refresh />
        </Subscription.Root>
      </Credits.Root>,
    );
    expect(convex.action).toHaveBeenLastCalledWith("creditsGetBalance", {});
    await act(async () =>
      [...container.querySelectorAll("button")]
        .find((candidate) => !candidate.disabled)!
        .click(),
    );
    expect(convex.action).toHaveBeenLastCalledWith("creditsGetBalance", {
      expectedEntityId: "user_1",
    });
  });

  it("sends a kept item callback with the entity shown when it was made", async () => {
    let kept: (() => void) | undefined;
    const Keep = () => {
      kept = useSubscriptionItem().onCheckout;
      return null;
    };
    const tree = (
      <Subscription.Root catalog={billingCatalog} plans={["business"]}>
        <Subscription.Item planId="business">
          <Keep />
        </Subscription.Item>
      </Subscription.Root>
    );
    await render(billingModel({ subscribed: false }), tree);
    const callback = kept;
    // The resolver's default moved; the kept callback still names the old one.
    await render(billingModel({ subscribed: false, entityId: "user_9" }), tree);
    await act(async () => {
      void callback?.();
    });
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ expectedEntityId: "user_1" }),
    );
  });

  it("resumes a saved choice checkout next to an active subscription", async () => {
    pendingCheckout.save({ productId: "prod_business_m" });
    await render(
      billingModel(),
      <Subscription.Root
        catalog={billingCatalog}
        plans={["team", "business"]}
        layout="choice"
      />,
    );
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ productId: "prod_business_m" }),
    );
  });

  it("clamps a group change to the cycles the choice can sell", async () => {
    const onCycleChange = vi.fn();
    await render(
      billingModel({ subscribed: false, alsoSubscribedTo: "prod_business_m" }),
      <Subscription.Root
        catalog={billingCatalog}
        groups={[
          { value: "monthly", label: "Team plans", plans: ["team"] },
          {
            value: "annual",
            label: "Annual plans",
            plans: ["business", "annual"],
          },
        ]}
        defaultCycle="every-month"
        onCycleChange={onCycleChange}
        layout="choice"
      />,
    );
    await act(async () =>
      [...container.querySelectorAll("label")]
        .find((label) => label.textContent?.includes("Annual plans"))!
        .click(),
    );
    const radios = [
      ...container.querySelectorAll<HTMLInputElement>(
        '[data-scope="radio-group"] input[type="radio"]',
      ),
    ];
    expect(radios.map((radio) => radio.value)).toEqual(["annual"]);
    expect(radios[0].checked).toBe(true);
    // The controlled cycle follows, not only the cycle the choice derives.
    expect(onCycleChange).toHaveBeenCalledWith("every-year");
  });
});

describe("saved intents and credits after the entity changed (React)", () => {
  it("resumes a saved checkout for the entity shown when it was saved", async () => {
    pendingCheckout.save({
      productId: "prod_business_m",
      expectedEntityId: "user_A",
    });
    await render(
      billingModel({ subscribed: false, entityId: "user_B" }),
      <Subscription.Root catalog={billingCatalog} plans={["business"]} />,
    );
    // The server refuses it, since the resolver now bills `user_B`.
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ expectedEntityId: "user_A" }),
    );
  });

  it("resumes a saved Product.Root checkout for the entity shown when it was saved", async () => {
    pendingCheckout.save({
      productId: "prod_business_m",
      expectedEntityId: "user_A",
    });
    await render(
      billingModel({ subscribed: false, entityId: "user_B" }),
      <Product.Root>
        <Product.Item productId="prod_business_m" type="one-time" />
      </Product.Root>,
    );
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ expectedEntityId: "user_A" }),
    );
  });

  const sentFrom = () =>
    convex.action.mock.calls.map(
      ([, args]) => (args as { successUrl?: string }).successUrl,
    );
  const productRootAt = (successUrl: string, key = successUrl) => (
    <Product.Root key={key} successUrl={successUrl}>
      <Product.Item productId="prod_business_m" type="one-time" />
    </Product.Root>
  );
  const withProvider = (node: ReactNode) => (
    <CreemConvexProvider api={billingApi}>{node}</CreemConvexProvider>
  );

  // Known, accepted cost: the intent is used up when the first root starts
  // resuming it, and that root's checkout is refused once it's unmounted.
  it("sends nothing when a Product.Root is replaced before its resumed checkout starts", async () => {
    pendingCheckout.save({ productId: "prod_business_m" });
    convex.state.model = billingModel({ subscribed: false });
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      await act(async () =>
        root.render(withProvider(productRootAt("https://app.test/first"))),
      );
      await act(async () =>
        root.render(withProvider(productRootAt("https://app.test/second"))),
      );
      await act(async () => {
        vi.runAllTimers();
      });
    } finally {
      vi.useRealTimers();
    }
    expect(sentFrom()).toEqual([]);
    expect(pendingCheckout.peek()).toBeNull();
  });

  it("resumes a Product.Root checkout next to a default Subscription.Root with an active subscription", async () => {
    pendingCheckout.save({ productId: "prod_business_m" });
    await render(
      billingModel(),
      <StrictMode>
        {productRootAt("https://app.test/product")}
        <Subscription.Root
          catalog={billingCatalog}
          plans={["team", "business"]}
          successUrl="https://app.test/subscription"
        />
      </StrictMode>,
    );
    expect(sentFrom()).toEqual(["https://app.test/product"]);
    expect(pendingCheckout.peek()).toBeNull();
  });

  it("resumes an intent saved for a later sign-in with the entity shown then", async () => {
    convex.state.model = billingModel({ subscribed: false });
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      // Signed in as one entity with nothing saved, then signed out.
      await act(async () =>
        root.render(withProvider(productRootAt("https://app.test/product"))),
      );
      convex.state.model = {
        ...billingModel({ subscribed: false }),
        user: null,
      };
      await act(async () =>
        root.render(withProvider(productRootAt("https://app.test/product"))),
      );
      // The checkout saved while signed out, then a sign-in as another one.
      pendingCheckout.save({ productId: "prod_business_m" });
      convex.state.model = {
        ...billingModel({ subscribed: false, entityId: "user_2" }),
        user: { id: "user_2", email: "c@d.com" },
      };
      await act(async () =>
        root.render(withProvider(productRootAt("https://app.test/product"))),
      );
      await act(async () => {
        vi.runAllTimers();
      });
    } finally {
      vi.useRealTimers();
    }
    expect(convex.action).toHaveBeenCalledTimes(1);
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ expectedEntityId: "user_2" }),
    );
  });

  it("sends a saved checkout once under StrictMode, from the first root on the page", async () => {
    pendingCheckout.save({ productId: "prod_business_m" });
    await render(
      billingModel({ subscribed: false }),
      <StrictMode>
        {productRootAt("https://app.test/first")}
        {productRootAt("https://app.test/second")}
        <Subscription.Root
          catalog={billingCatalog}
          plans={["team", "business"]}
          layout="choice"
          successUrl="https://app.test/subscription"
        />
      </StrictMode>,
    );
    expect(sentFrom()).toEqual(["https://app.test/first"]);
    expect(pendingCheckout.peek()).toBeNull();
  });

  it("sends a Product.Root checkout under StrictMode", async () => {
    await render(
      billingModel({ subscribed: false }),
      <StrictMode>
        <Product.Root>
          <Product.Item productId="prod_business_m" type="one-time" />
        </Product.Root>
      </StrictMode>,
    );
    await act(async () =>
      [...container.querySelectorAll("button")]
        .find((candidate) => !candidate.disabled)!
        .click(),
    );
    expect(convex.action).toHaveBeenCalledTimes(1);
  });

  it("drops a saved choice checkout of a tier subscribed at another cycle", async () => {
    pendingCheckout.save({ productId: "prod_pro_y" });
    await render(
      billingModel({ subscribed: false, alsoSubscribedTo: "prod_pro_m" }),
      <Subscription.Root
        catalog={billingCatalog}
        plans={["pro", "business"]}
        layout="choice"
      />,
    );
    expect(convex.action).not.toHaveBeenCalled();
  });

  it("refreshes credits for the current entity after an entity-changed refusal", async () => {
    convex.action.mockResolvedValueOnce({ balance: "5", entityId: "user_1" });
    await render(
      billingModel(),
      <Credits.Root>
        <Credits.Amount />
        <Credits.Refresh />
      </Credits.Root>,
    );
    const refresh = () =>
      act(async () =>
        [...container.querySelectorAll("button")]
          .find((candidate) => !candidate.disabled)!
          .click(),
      );
    convex.action.mockRejectedValueOnce(
      new ConvexError({
        code: "entity-changed",
        message: "The billing entity changed, so nothing was sent",
      }),
    );
    await refresh();
    expect(container.textContent).not.toContain("5");
    convex.action.mockResolvedValueOnce({ balance: "9", entityId: "user_2" });
    await refresh();
    expect(convex.action).toHaveBeenLastCalledWith("creditsGetBalance", {});
  });
});
