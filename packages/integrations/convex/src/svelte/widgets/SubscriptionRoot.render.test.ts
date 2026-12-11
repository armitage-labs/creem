// @vitest-environment jsdom
import { flushSync, mount, tick, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConvexError } from "convex/values";
import SubscriptionRootScope from "./SubscriptionRootScope.test.svelte";
import MixedRoots from "./MixedRoots.test.svelte";
import ProductRootGuard from "./ProductRootGuard.test.svelte";
import RootWithChild from "./RootWithChild.test.svelte";
import KnownItems from "./KnownItems.test.svelte";
import SubscriptionSection from "./SubscriptionSection.test.svelte";
import { pendingCheckout } from "../../core/pendingCheckout.js";
import {
  CREEM_CONVEX_CONTEXT_KEY,
  type CreemConvexContextValue,
} from "../creemConvexContext.js";
import type { ConnectedBillingApi, ConnectedBillingModel } from "./types.js";
import {
  billingApi,
  billingCatalog,
  billingModel,
  refusedActivations,
  sectionCatalog,
  sectionPlans,
  withoutIds,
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
  // Set by the mock: tells the rendered roots that `state.model` changed, as
  // a Convex query does when its result arrives.
  const changed = { model: () => {} };
  return { state, action, mutation, changed, client: { action, mutation } };
});

vi.mock("convex-svelte", async () => {
  const { createSubscriber } = await import("svelte/reactivity");
  const subscribe = createSubscriber((update) => {
    convex.changed.model = update;
    return () => (convex.changed.model = () => {});
  });
  return {
    useQuery: (_ref: unknown, args: unknown) => {
      convex.state.queryArgs.push(typeof args === "function" ? args() : args);
      return {
        get data() {
          subscribe();
          return convex.state.model;
        },
        get error() {
          return convex.state.error;
        },
      };
    },
    useConvexClient: () => convex.client,
  };
});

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
  api: ConnectedBillingApi = billingApi,
) => {
  convex.state.model = model;
  target = document.createElement("div");
  document.body.append(target);
  const provider: CreemConvexContextValue = { api };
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

// The button labelled `label` on the card titled `title`.
const cardButton = (title: string, label = "Subscribe") =>
  [...target.querySelectorAll<HTMLElement>("section")]
    .filter((card) => card.querySelector("h3")?.textContent?.trim() === title)
    .flatMap((card) => [...card.querySelectorAll("button")])
    .find((candidate) => candidate.textContent?.trim() === label)!;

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

  it("checks out a card with the root's units for a named entity", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    show(billingModel({ subscribed: false }), { entityId: "org_2", units: 4 });
    cardButton("Business").click();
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

describe("<Subscription.Root> call to action names (Svelte)", () => {
  it("names each card's call to action with its plan", async () => {
    show(billingModel({ subscribed: false }));
    await settle();
    // The cards: the innermost sections.
    const cards = [...target!.querySelectorAll<HTMLElement>("section")].filter(
      (section) => !section.querySelector("section"),
    );
    const ctas = cards.map((card) => {
      const button = [...card.querySelectorAll("button")].find(
        (candidate) => candidate.textContent?.trim() === "Subscribe",
      )!;
      return {
        title: card.querySelector("h3")!.textContent!.trim(),
        visible: button.textContent!.trim(),
        name: button.getAttribute("aria-label") ?? button.textContent!.trim(),
      };
    });
    expect(ctas.length).toBeGreaterThan(1);
    // The visible label stays; the name adds the plan, so each one differs.
    for (const cta of ctas) {
      expect(cta.visible).toBe("Subscribe");
      expect(cta.name).toBe(`Subscribe, ${cta.title}`);
    }
    expect(new Set(ctas.map((cta) => cta.name)).size).toBe(ctas.length);
  });
});

describe("the cycle the cards start on (Svelte)", () => {
  const proOnly = { plans: ["pro"], showUnitPicker: false };
  const subscribedToPro = (productId: string, interval: string) =>
    billingModel({ subscribedTo: productId, subscribedInterval: interval });
  const proAndTeam = [
    { value: "pro", label: "Pro plans", plans: ["pro"] },
    { value: "team", label: "Team plans", plans: ["team"] },
  ];
  // The checked cycle tab; a group selector's checked tab is left out.
  const selectedTab = () =>
    [...target.querySelectorAll('[data-part="item"][data-state="checked"]')]
      .map((tab) => tab.textContent?.trim())
      .find((text) => text === "Monthly" || text === "Yearly");
  const currentCard = () =>
    [...target.querySelectorAll("section")]
      .find((card) => card.textContent?.includes("Current plan"))
      ?.querySelector("h3")
      ?.textContent?.trim();
  const pick = async (label: string) => {
    [...target.querySelectorAll<HTMLElement>('[data-part="item"]')]
      .find((item) => item.textContent?.trim() === label)!
      .querySelector("input")!
      .click();
    await settle();
  };
  const arrive = async (model: ConnectedBillingModel) => {
    convex.state.model = model;
    convex.changed.model();
    await settle();
  };

  it("starts a yearly subscriber on the yearly tab, on their current card", () => {
    show(subscribedToPro("prod_pro_y", "every-year"), proOnly);
    expect(selectedTab()).toBe("Yearly");
    expect(currentCard()).toBe("Pro");
  });

  it("follows a subscription that loads after mount", async () => {
    show(null, proOnly);
    await arrive(subscribedToPro("prod_pro_y", "every-year"));
    expect(selectedTab()).toBe("Yearly");
    expect(currentCard()).toBe("Pro");
  });

  it("keeps the person's pick when the subscription loads after it", async () => {
    show(billingModel({ subscribed: false }), proOnly);
    expect(selectedTab()).toBe("Monthly");
    await pick("Yearly");
    expect(selectedTab()).toBe("Yearly");
    await arrive(subscribedToPro("prod_pro_m", "every-month"));
    expect(selectedTab()).toBe("Yearly");
  });

  it("comes back to the subscription's cycle after a group without it", async () => {
    const onCycleChange = vi.fn();
    show(subscribedToPro("prod_pro_y", "every-year"), {
      groups: proAndTeam,
      showUnitPicker: false,
      onCycleChange,
    });
    expect(selectedTab()).toBe("Yearly");
    await pick("Team plans");
    // One cycle in the team group, so no cycle selector.
    expect(selectedTab()).toBeUndefined();
    await pick("Pro plans");
    expect(selectedTab()).toBe("Yearly");
    expect(currentCard()).toBe("Pro");
    expect(onCycleChange.mock.calls).toEqual([["every-month"], ["every-year"]]);
  });

  it("keeps an explicit default's clamp through a group without it", async () => {
    const onCycleChange = vi.fn();
    show(subscribedToPro("prod_pro_y", "every-year"), {
      groups: proAndTeam,
      showUnitPicker: false,
      defaultCycle: "every-year",
      onCycleChange,
    });
    expect(selectedTab()).toBe("Yearly");
    await pick("Team plans");
    await pick("Pro plans");
    // A root with a default doesn't follow the subscription: the clamp to the
    // team group's monthly cycle is stored, as before.
    expect(selectedTab()).toBe("Monthly");
    expect(onCycleChange.mock.calls).toEqual([["every-month"]]);
  });

  it("keeps a picked cycle through a group without it as that group's cycle", async () => {
    show(billingModel({ subscribed: false }), {
      groups: proAndTeam,
      showUnitPicker: false,
    });
    await pick("Yearly");
    await pick("Team plans");
    await pick("Pro plans");
    // The clamp to the team group's monthly cycle is stored, as before.
    expect(selectedTab()).toBe("Monthly");
  });

  it("lets an explicit defaultCycle win over the subscription", () => {
    show(subscribedToPro("prod_pro_y", "every-year"), {
      ...proOnly,
      defaultCycle: "every-month",
    });
    expect(selectedTab()).toBe("Monthly");
  });

  it("starts monthly without a subscription", () => {
    show(billingModel({ subscribed: false }), proOnly);
    expect(selectedTab()).toBe("Monthly");
  });
});

describe("a composed default section (Svelte)", () => {
  const showSection = (
    mode: "default" | "item" | "grid" | "grid-composed",
    showUnitPicker = true,
    extra: Record<string, unknown> = {},
  ) => {
    convex.state.model = billingModel({ subscribed: false });
    target = document.createElement("div");
    document.body.append(target);
    const provider: CreemConvexContextValue = { api: billingApi };
    component = mount(SubscriptionSection, {
      target,
      props: {
        mode,
        rootProps: {
          catalog: sectionCatalog,
          showUnitPicker,
          ...extra,
          ...(mode === "grid" || mode === "grid-composed"
            ? {}
            : { plans: sectionPlans }),
        },
      },
      context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
    });
    flushSync();
    return target;
  };
  const html = (root: Element | null) =>
    withoutIds(root!.innerHTML.replace(/<!---->/g, ""));
  const remount = async () => {
    await unmount(component!);
    component = undefined;
    target.remove();
  };

  it.each([true, false])(
    "renders the default section's DOM when the item snippet composes the default parts (showUnitPicker: %s)",
    async (showUnitPicker) => {
      const fallback = html(showSection("default", showUnitPicker));
      await remount();
      expect(html(showSection("item", showUnitPicker))).toBe(fallback);
      // The enterprise card and the trial plan's own grid below are there.
      expect(target.textContent).toContain("Contact sales");
      expect(target.querySelectorAll("section section section")).toHaveLength(
        4,
      );
    },
  );

  it("gives the default cards, and an item's default parts, the root's classes", async () => {
    const classes = { price: { suffix: "root-suffix" }, badge: "root-badge" };
    const expectRootClasses = () => {
      const lastClass = (element: Element) =>
        (element.getAttribute("class") ?? "").split(" ").at(-1);
      const spans = [...target.querySelectorAll("section section span")];
      const suffixes = spans.filter((span) => span.textContent === "/mo");
      const badge = spans.find(
        (span) => span.textContent?.trim() === "Recommended",
      );
      expect(suffixes.length).toBeGreaterThan(0);
      expect(suffixes.map(lastClass)).toEqual(
        suffixes.map(() => "root-suffix"),
      );
      expect(lastClass(badge!)).toBe("root-badge");
    };
    showSection("default", true, { classes });
    expectRootClasses();
    await remount();
    showSection("grid", true, { classes });
    expectRootClasses();
  });

  it.each([true, false])(
    "renders composed items like default items (showUnitPicker: %s)",
    async (showUnitPicker) => {
      const items = html(showSection("grid", showUnitPicker));
      await remount();
      expect(html(showSection("grid-composed", showUnitPicker))).toBe(items);
    },
  );

  it("lays out a section composed with Subscription.Grid like the default one", async () => {
    const section = html(
      showSection("default").querySelector("section > section"),
    );
    await remount();
    expect(html(showSection("grid").querySelector("section"))).toBe(section);
    // Only the paid grid, where a plan offers a trial, keeps the caption row.
    const reserved = [...target.querySelectorAll("section section")].map(
      (card) => card.querySelector('[data-part="trial-caption"]') != null,
    );
    expect(reserved).toEqual([true, true, true, false]);
  });
});

describe("<Subscription.Root unstyled> (Svelte)", () => {
  const classed = (scope: ParentNode) =>
    [...scope.querySelectorAll("[class]")].filter(
      (element) => element.getAttribute("class") !== "",
    );

  it("renders the scheduled-change banner without built-in classes", () => {
    show(billingModel({ cancelAtPeriodEnd: true }), { unstyled: true });
    expect(button("Undo cancellation")).toBeDefined();
    expect(classed(target)).toEqual([]);
  });

  it.each([
    ["cancel", "Cancel subscription", "Yes, cancel"],
    ["switch", "Switch plan", "Confirm switch"],
  ])(
    "renders the %s confirmation without built-in classes",
    async (_, open, confirm) => {
      show(billingModel(), { unstyled: true });
      button(open)!.click();
      await settle();
      const dialog = button(confirm)!.closest('[data-part="positioner"]')!;
      expect(classed(dialog)).toEqual([]);
      expect(dialog.getAttribute("class") ?? "").toBe("");
    },
  );

  it("renders no built-in class in the grid, the selectors or the cards", () => {
    // jsdom has no `ResizeObserver`, which the segment group's indicator uses.
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    show(billingModel({ subscribed: false }), {
      plans: ["team", "business", "pro"],
      unstyled: true,
    });
    // `pro` has two cycles, so the interval selector renders too.
    expect(target.querySelectorAll("h3")).toHaveLength(3);
    expect(target.querySelector('[data-scope="segment-group"]')).not.toBeNull();
    for (const element of target.querySelectorAll("*")) {
      expect(element.getAttribute("class") ?? "").toBe("");
    }
  });
});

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
    show(billingModel({ subscribed: false }), {
      entityId: "org_2",
      onBeforeCheckout,
    });
    cardButton("Business").click();
    await settle();
    expect(onBeforeCheckout).toHaveBeenCalledWith({
      productId: "prod_business_m",
      units: 1,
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
    show(billingModel({ subscribed: false }), {
      onBeforeCheckout: () => {
        throw new Error("guard broke");
      },
    });
    const checkout = cardButton("Business");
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

  it("shows a failed load through the labels and the actionError class", async () => {
    convex.state.error = new ConvexError({
      code: "not_allowed",
      message: "server text",
    });
    show(null, {
      labels: { subscription: { errors: { not_allowed: "Nicht erlaubt" } } },
      classes: { actionError: "app-error" },
    });
    let alert = target.querySelector('[role="alert"]')!;
    expect(alert.textContent?.trim()).toBe("Nicht erlaubt");
    const tokens = alert.getAttribute("class")!.split(" ");
    expect(tokens).toContain("creem-base:bg-error-surface-subtle");
    expect(tokens.at(-1)).toBe("app-error");

    await unmount(component!);
    component = undefined;
    target.remove();
    convex.state.error = new Error("offline");
    show(null, { classes: { actionError: "app-error" }, unstyled: true });
    alert = target.querySelector('[role="alert"]')!;
    expect(alert.textContent?.trim()).toBe("Billing could not be loaded");
    expect(alert.getAttribute("class")).toBe("app-error");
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

describe("a failed action's message (Svelte)", () => {
  const activate = async (
    error: unknown,
    props: Record<string, unknown> = {},
  ) => {
    convex.mutation.mockRejectedValueOnce(error);
    show(billingModel({ subscribed: false }), {
      plans: ["no-card-trial", "business"],
      ...props,
    });
    button("Start trial")!.click();
    await settle();
    return target.querySelector<HTMLElement>('[role="alert"]');
  };

  it.each(refusedActivations())(
    "announces a refused activation: $name",
    async ({ error, labels, shown }) => {
      const alert = await activate(error, labels ? { labels } : {});
      expect(alert?.textContent?.trim()).toBe(shown);
    },
  );

  it("shows a throwing activation guard as a failed activation", async () => {
    show(billingModel({ subscribed: false }), {
      plans: ["no-card-trial", "business"],
      onBeforePlanActivation: () => Promise.reject(new Error("guard broke")),
    });
    button("Start trial")!.click();
    await settle();
    expect(target.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      "Activation failed",
    );
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("shows a throwing plan-change guard through the labels", async () => {
    show(billingModel(), {
      labels: { subscription: { errors: { not_now: "Nicht jetzt" } } },
      onBeforePlanChange: () =>
        Promise.reject(new ConvexError({ code: "not_now", message: "x" })),
    });
    button("Switch plan")!.click();
    await settle();
    expect(target.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      "Nicht jetzt",
    );
  });

  it("announces and scrolls to a second identical failure again", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      // A throwing guard sets the message without clearing it first.
      show(billingModel({ subscribed: false }), {
        plans: ["no-card-trial", "business"],
        onBeforePlanActivation: () => Promise.reject(new Error("guard broke")),
      });
      button("Start trial")!.click();
      await settle();
      const first = target.querySelector('[role="alert"]');
      button("Start trial")!.click();
      await settle();
      const second = target.querySelector('[role="alert"]');
      expect(second?.textContent?.trim()).toBe("Activation failed");
      expect(second).not.toBe(first);
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("scrolls the message into view", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      await activate(new Error("network down"));
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("takes the root's actionError class, and keeps only it when unstyled", async () => {
    const classes = { actionError: "app-error" };
    let alert = await activate(new Error("network down"), { classes });
    const tokens = alert!.getAttribute("class")!.split(" ");
    expect(tokens.at(-1)).toBe("app-error");
    expect(tokens[0]).toMatch(/^creem-base:/);

    await unmount(component!);
    component = undefined;
    target.remove();
    alert = await activate(new Error("network down"), {
      classes,
      unstyled: true,
    });
    expect(alert!.getAttribute("class")).toBe("app-error");
  });
});

describe("a saved checkout in a named-entity root (Svelte)", () => {
  it("resumes when the entity's subscription is outside this root's plans", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m", entityId: "org_2" });
    show(billingModel({ subscribed: false, alsoSubscribedTo: "prod_pro_m" }), {
      entityId: "org_2",
    });
    await settle();
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ productId: "prod_business_m" }),
    );
  });

  it("judges it against an explicit item's plan after sign-in", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m", entityId: "org_2" });
    convex.state.model = billingModel({
      subscribed: false,
      alsoSubscribedTo: "prod_pro_m",
    });
    target = document.createElement("div");
    document.body.append(target);
    const provider: CreemConvexContextValue = { api: billingApi };
    component = mount(SubscriptionSection, {
      target,
      props: {
        mode: "single-item",
        rootProps: { catalog: billingCatalog, entityId: "org_2" },
      },
      context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
    });
    flushSync();
    await settle();
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ productId: "prod_business_m" }),
    );
  });

  it("refuses it while checkout isn't allowed", async () => {
    pendingCheckout.save({ productId: "prod_business_m", entityId: "org_2" });
    show(billingModel({ subscribed: false }), {
      entityId: "org_2",
      permissions: { canCheckout: false },
    });
    await settle();
    expect(convex.action).not.toHaveBeenCalled();
  });

  it.each([
    ["leaves it for another root while its group hides the product", "teams"],
    ["resumes it in the group that shows the product", "business"],
  ])("%s", async (_, group) => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m", entityId: "org_2" });
    show(billingModel({ subscribed: false }), {
      entityId: "org_2",
      plans: undefined,
      groups: [
        { value: "teams", label: "Teams", plans: ["team"] },
        { value: "business", label: "Business", plans: ["business"] },
      ],
      group,
    });
    await settle();
    if (group === "teams") {
      expect(convex.action).not.toHaveBeenCalled();
      expect(pendingCheckout.peek()).toEqual({
        productId: "prod_business_m",
        entityId: "org_2",
      });
    } else {
      expect(convex.action).toHaveBeenCalledWith(
        "checkoutsCreate",
        expect.objectContaining({ productId: "prod_business_m" }),
      );
    }
  });

  it("drops it while the entity subscribes to one of this root's plans", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m", entityId: "org_2" });
    show(billingModel(), { entityId: "org_2" });
    await settle();
    expect(convex.action).not.toHaveBeenCalled();
    expect(pendingCheckout.peek()).toBeNull();
  });
});

describe("card actions without their handler (Svelte)", () => {
  const checkoutOnlyApi = {
    ...billingApi,
    subscriptions: undefined,
    plans: undefined,
  } as unknown as ConnectedBillingApi;

  it("offers no switch to a subscriber when the API can't switch, and sends nothing", () => {
    show(billingModel(), {}, checkoutOnlyApi);
    expect(target.textContent).toContain("Business");
    expect(button("Switch plan")).toBeUndefined();
    expect(target.textContent).not.toContain("Subscribe");
    expect(convex.action).not.toHaveBeenCalled();
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("offers a paid switch only with subscriptions.update", () => {
    const activateOnly = {
      ...billingApi,
      subscriptions: { cancel: "subscriptionsCancel" },
    } as unknown as ConnectedBillingApi;
    show(billingModel(), {}, activateOnly);
    expect(button("Switch plan")).toBeUndefined();
  });

  it("offers an activation only with plans.activate", () => {
    const updateOnly = {
      ...billingApi,
      plans: undefined,
    } as unknown as ConnectedBillingApi;
    show(
      billingModel({ subscribed: false }),
      { plans: ["no-card-trial", "business"] },
      updateOnly,
    );
    expect(button("Start trial")).toBeUndefined();
    expect(button("Subscribe")).toBeDefined();
  });

  it("offers no switch to a subscriber without the permission", () => {
    show(billingModel(), { permissions: { canChangeSubscription: false } });
    expect(button("Switch plan")).toBeUndefined();
  });

  it.each([
    { name: "the API can't switch", api: checkoutOnlyApi, rootProps: {} },
    {
      name: "the permission is off",
      api: billingApi,
      rootProps: { permissions: { canChangeSubscription: false } },
    },
  ])(
    "offers no switch from a Subscription.Item when $name",
    ({ api, rootProps }) => {
      convex.state.model = billingModel({
        subscribed: false,
        alsoSubscribedTo: "prod_pro_m",
      });
      target = document.createElement("div");
      document.body.append(target);
      const provider: CreemConvexContextValue = { api };
      component = mount(SubscriptionSection, {
        target,
        props: {
          mode: "grid",
          rootProps: { catalog: sectionCatalog, ...rootProps },
        },
        context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
      });
      flushSync();
      // `pro` is subscribed, so `business` would be a switch.
      expect(target.textContent).toContain("Current plan");
      expect(button("Switch plan")).toBeUndefined();
    },
  );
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
      model: billingModel({ subscribed: false }),
      props: { onBeforeCheckout: hold },
      start: async () => {
        cardButton("Business").click();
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
  const checkout = async () => {
    cardButton("Business").click();
    await settle();
  };
  const click = async (label: string) => {
    button(label)?.click();
    await settle();
  };

  it("sends the shown entity with a checkout", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    show(billingModel({ subscribed: false }));
    await checkout();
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
    show(billingModel({ subscribed: false }), { onBeforeCheckout });
    await checkout();
    // The resolver's default moved to another entity meanwhile.
    convex.state.model = billingModel({
      subscribed: false,
      entityId: "user_9",
    });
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
    show(billingModel({ subscribed: false }), { onBeforeCheckout });
    cardButton("Business").click();
    await settle();
    await unmount(component!);
    component = undefined;
    release(true);
    await settle();
    expect(convex.action).not.toHaveBeenCalled();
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
