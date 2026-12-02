// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreemConvexProvider } from "../CreemConvexProvider.js";
import { Product, Subscription } from "./index.js";
import type { ConnectedBillingModel } from "./types.js";
import { pendingCheckout } from "../../core/pendingCheckout.js";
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
  const state = { model: null as unknown };
  const action = vi.fn();
  const mutation = vi.fn();
  const useQuery = vi.fn(() => state.model);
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
  convex.action.mockReset();
  convex.mutation.mockReset();
  convex.useQuery.mockClear();
  pendingCheckout.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  // Portalled dialogs can outlive their root in jsdom.
  document.body.replaceChildren();
});

const show = async (
  model: ConnectedBillingModel,
  props: Partial<Parameters<typeof Subscription.Root>[0]> = {},
) => {
  convex.state.model = model;
  await act(async () => {
    root.render(
      <CreemConvexProvider api={billingApi}>
        <Subscription.Root
          catalog={billingCatalog}
          plans={["team", "business"]}
          showUnitPicker
          {...props}
        />
      </CreemConvexProvider>,
    );
  });
};

const buttons = () => [...container.querySelectorAll("button")];
const offered = (label: string) =>
  buttons().some((button) => button.textContent === label && !button.disabled);

describe("<Subscription.Root entityId> (React)", () => {
  it("offers plan change, cancel and unit update without entityId", async () => {
    await show(billingModel());
    expect(offered("Switch plan")).toBe(true);
    expect(offered("Cancel subscription")).toBe(true);
    expect(offered("Change units")).toBe(true);
  });

  it("offers no plan change, cancel or unit update for a named entity", async () => {
    await show(billingModel(), { entityId: "org_2" });
    expect(convex.useQuery).toHaveBeenCalledWith("uiModel", {
      entityId: "org_2",
    });
    expect(offered("Switch plan")).toBe(false);
    expect(offered("Cancel subscription")).toBe(false);
    expect(offered("Change units")).toBe(false);
  });

  it("offers resume without entityId and not for a named entity", async () => {
    await show(billingModel({ cancelAtPeriodEnd: true }));
    expect(offered("Undo cancellation")).toBe(true);

    await show(billingModel({ cancelAtPeriodEnd: true }), {
      entityId: "org_2",
    });
    expect(offered("Undo cancellation")).toBe(false);
  });

  it('checks out the chosen plan with the root\'s units in layout="choice"', async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    await show(billingModel(), {
      entityId: "org_2",
      layout: "choice",
      units: 4,
    });
    const checkout = container.querySelector<HTMLButtonElement>(
      '[data-part="checkout"]',
    )!;
    await act(async () => checkout.click());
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

// Dialogs render in a portal, outside the container.
const button = (label: string) =>
  [...document.body.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label,
  );
// A closed Ark dialog can stay mounted; its content then reads "closed".
const dialogOpen = (label: string) =>
  button(label)
    ?.closest('[data-part="content"]')
    ?.getAttribute("data-state") === "open";

describe("<Subscription.Root> when entityId changes (React)", () => {
  it("sends no cancellation from a dialog opened for the default entity", async () => {
    await show(billingModel());
    await act(async () => button("Cancel subscription")!.click());
    expect(dialogOpen("Yes, cancel")).toBe(true);

    await show(billingModel(), { entityId: "org_2" });
    // Closed by the change itself, before anything is clicked.
    expect(dialogOpen("Yes, cancel")).toBe(false);
    await act(async () => button("Yes, cancel")?.click());
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("sends no plan switch from a dialog opened for the default entity", async () => {
    await show(billingModel());
    await act(async () => button("Switch plan")!.click());
    expect(dialogOpen("Confirm switch")).toBe(true);

    await show(billingModel(), { entityId: "org_2" });
    // Closed by the change itself, before anything is clicked.
    expect(dialogOpen("Confirm switch")).toBe(false);
    await act(async () => button("Confirm switch")?.click());
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("sends no checkout started for one entity once the root bills another", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    let release: (proceed: boolean) => void = () => {};
    const onBeforeCheckout = vi.fn(
      () => new Promise<boolean>((resolve) => (release = resolve)),
    );
    await show(billingModel(), {
      entityId: "org_2",
      layout: "choice",
      onBeforeCheckout,
    });
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[data-part="checkout"]')!
        .click(),
    );
    expect(onBeforeCheckout).toHaveBeenCalledWith({
      productId: "prod_business_m",
      units: undefined,
      entityId: "org_2",
      expectedEntityId: "user_1",
    });

    await show(billingModel(), {
      entityId: "org_3",
      layout: "choice",
      onBeforeCheckout,
    });
    await act(async () => release(true));
    expect(convex.action).not.toHaveBeenCalled();
    expect(container.textContent).toContain(
      "The billing entity changed, so nothing was sent",
    );
  });

  it("resumes a saved checkout only in a root for the same entity", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m" });
    await show(billingModel({ subscribed: false }), { entityId: "org_2" });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(convex.action).not.toHaveBeenCalled();
    expect(pendingCheckout.peek()).toEqual({ productId: "prod_business_m" });
  });

  it("resumes a saved checkout for its named entity", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m", entityId: "org_2" });
    await show(billingModel({ subscribed: false }), { entityId: "org_2" });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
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
    await show(billingModel(), {
      layout: "choice",
      onBeforeCheckout: () => {
        throw new Error("guard broke");
      },
    });
    const checkout = container.querySelector<HTMLButtonElement>(
      '[data-part="checkout"]',
    )!;
    await act(async () => checkout.click());
    expect(container.textContent).toContain("Checkout failed");
    expect(convex.action).not.toHaveBeenCalled();
    expect(checkout.disabled).toBe(false);
  });
});

describe("<Subscription.Root> when a permission is revoked (React)", () => {
  it("sends no cancellation once cancelling isn't allowed", async () => {
    await show(billingModel());
    await act(async () => button("Cancel subscription")!.click());
    await show(billingModel(), {
      permissions: { canCancelSubscription: false },
    });
    await act(async () => button("Yes, cancel")?.click());
    expect(convex.mutation).not.toHaveBeenCalled();
    expect(dialogOpen("Yes, cancel")).toBe(false);
  });

  it("sends no plan switch once switching isn't allowed", async () => {
    await show(billingModel());
    await act(async () => button("Switch plan")!.click());
    await show(billingModel(), {
      permissions: { canChangeSubscription: false },
    });
    await act(async () => button("Confirm switch")?.click());
    expect(convex.mutation).not.toHaveBeenCalled();
    expect(dialogOpen("Confirm switch")).toBe(false);
  });

  it("sends no unit update once updating units isn't allowed", async () => {
    await show(billingModel());
    await act(async () => button("Change units")!.click());
    await act(async () =>
      document.body
        .querySelector<HTMLButtonElement>('[aria-label="Increase value"]')!
        .click(),
    );
    await act(async () => button("Update")!.click());
    expect(dialogOpen("Confirm update")).toBe(true);

    await show(billingModel(), { permissions: { canUpdateUnits: false } });
    await act(async () => button("Confirm update")?.click());
    expect(convex.mutation).not.toHaveBeenCalled();
    expect(dialogOpen("Confirm update")).toBe(false);
  });
});

describe("<Subscription.Root> app-plan activation (React)", () => {
  it("activates nothing when the root names an entity while the guard awaits", async () => {
    let release: (proceed: boolean) => void = () => {};
    const onBeforePlanActivation = vi.fn(
      () => new Promise<boolean>((resolve) => (release = resolve)),
    );
    const props = {
      plans: ["no-card-trial", "business"],
      onBeforePlanActivation,
    };
    await show(billingModel({ subscribed: false }), props);
    await act(async () => button("Start trial")!.click());
    expect(onBeforePlanActivation).toHaveBeenCalledWith({
      planId: "no-card-trial",
    });

    await show(billingModel({ subscribed: false }), {
      ...props,
      entityId: "org_2",
    });
    await act(async () => release(true));
    expect(convex.mutation).not.toHaveBeenCalled();
  });
});

describe('<Subscription.Root layout="choice"> (React)', () => {
  it("opens on a cycle it can sell, not on a trial's", async () => {
    await show(billingModel({ subscribed: false }), {
      plans: ["trial", "annual"],
      layout: "choice",
      defaultCycle: "every-month",
    });
    const radios = [
      ...container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    ];
    expect(radios.map((radio) => radio.value)).toEqual(["annual"]);
    expect(radios[0].checked).toBe(true);
  });

  it("opens on the cycle left to buy when the others are subscribed", async () => {
    await show(billingModel({ alsoSubscribedTo: "prod_business_m" }), {
      plans: ["team", "business", "annual"],
      layout: "choice",
      intervalSelector: "hidden",
    });
    const radios = [
      ...container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    ];
    expect(radios.map((radio) => radio.value)).toEqual(["annual"]);
    expect(radios[0].checked).toBe(true);
    expect(
      container.querySelector<HTMLButtonElement>('[data-part="checkout"]')!
        .disabled,
    ).toBe(false);
  });

  it("sells none of several subscribed plans again", async () => {
    await show(billingModel({ alsoSubscribedTo: "prod_business_m" }), {
      layout: "choice",
    });
    const radios = [
      ...container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    ];
    expect(radios.map((radio) => radio.disabled)).toEqual([true, true]);
    expect(
      container.querySelector<HTMLButtonElement>('[data-part="checkout"]')!
        .disabled,
    ).toBe(true);
  });
});

describe("<Product.Root> next to a named <Subscription.Root> (React)", () => {
  it("leaves a named intent for the subscription root that bills it", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    convex.state.model = billingModel({ subscribed: false });
    pendingCheckout.save({ productId: "prod_business_m", entityId: "org_2" });
    await act(async () => {
      root.render(
        <CreemConvexProvider api={billingApi}>
          <Product.Root>
            <Product.Item productId="prod_business_m" type="recurring" />
          </Product.Root>
          <Subscription.Root
            catalog={billingCatalog}
            plans={["team", "business"]}
            entityId="org_2"
          />
        </CreemConvexProvider>,
      );
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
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
    await act(async () => {
      root.render(
        <CreemConvexProvider api={billingApi}>
          <Product.Root
            onBeforeCheckout={() => {
              throw new Error("guard broke");
            }}
          >
            <Product.Item productId="prod_business_m" type="one-time" />
          </Product.Root>
        </CreemConvexProvider>,
      );
    });
    const checkout = [...container.querySelectorAll("button")].find(
      (candidate) => !candidate.disabled,
    )!;
    await act(async () => checkout.click());
    expect(container.textContent).toContain("Checkout failed");
    expect(convex.action).not.toHaveBeenCalled();
  });
});

describe("<Subscription.Root> billing gate (React)", () => {
  // Each action starts for the default entity, the root then names one, and
  // the action is finished: no billing call may go out.
  let release: ((proceed: boolean) => void) | undefined;
  const hold = () => new Promise<boolean>((resolve) => (release = resolve));
  // Each start leaves its action pending: a guard waiting or a dialog open.
  const held = () => expect(release).toBeDefined();
  const click = async (label: string) =>
    act(async () => button(label)?.click());

  const actions: {
    name: string;
    model: ConnectedBillingModel;
    props?: Partial<Parameters<typeof Subscription.Root>[0]>;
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
      start: () =>
        act(async () =>
          container
            .querySelector<HTMLButtonElement>('[data-part="checkout"]')!
            .click(),
        ),
      finish: () => act(async () => release!(true)),
    },
    {
      name: "plan switch",
      ready: held,
      model: billingModel(),
      props: { onBeforePlanChange: hold },
      start: () => click("Switch plan"),
      finish: async () => {
        await act(async () => release!(true));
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
        await act(async () =>
          document.body
            .querySelector<HTMLButtonElement>('[aria-label="Increase value"]')!
            .click(),
        );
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
      finish: () => act(async () => release!(true)),
    },
  ];

  it.each(actions)(
    "sends no $name started for the default entity",
    async ({ model, props = {}, start, ready, finish }) => {
      release = undefined;
      convex.action.mockReturnValue(new Promise(() => {}));
      await show(model, props);
      await start();
      ready();
      await show(model, { ...props, entityId: "org_2" });
      await finish();
      expect(convex.mutation).not.toHaveBeenCalled();
      expect(convex.action).not.toHaveBeenCalled();
    },
  );

  it("sends a default checkout from Product.Root inside a default root only", async () => {
    release = undefined;
    convex.action.mockReturnValue(new Promise(() => {}));
    const render = (entityId?: string) =>
      act(async () => {
        root.render(
          <CreemConvexProvider api={billingApi}>
            <Subscription.Root
              catalog={billingCatalog}
              plans={["team"]}
              entityId={entityId}
            >
              <Product.Root onBeforeCheckout={hold}>
                <Product.Item productId="prod_business_m" type="one-time" />
              </Product.Root>
            </Subscription.Root>
          </CreemConvexProvider>,
        );
      });
    convex.state.model = billingModel({ subscribed: false });
    await render();
    await act(async () =>
      [...container.querySelectorAll("button")]
        .find((candidate) => !candidate.disabled)!
        .click(),
    );
    held();
    await render("org_2");
    await act(async () => release!(true));
    expect(convex.action).not.toHaveBeenCalled();
  });
});
