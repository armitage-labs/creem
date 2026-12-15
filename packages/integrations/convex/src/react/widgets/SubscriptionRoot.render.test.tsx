// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { ConvexError } from "convex/values";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreemConvexProvider } from "../CreemConvexProvider.js";
import { Product, Subscription } from "./index.js";
import type { ConnectedBillingApi, ConnectedBillingModel } from "./types.js";
import { pendingCheckout } from "../../core/pendingCheckout.js";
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
  // `undefined` while the query loads, as `useQuery` returns it.
  model: ConnectedBillingModel | undefined,
  props: Partial<Parameters<typeof Subscription.Root>[0]> = {},
  api: ConnectedBillingApi = billingApi,
) => {
  convex.state.model = model;
  await act(async () => {
    root.render(
      <CreemConvexProvider api={api}>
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
// The button labelled `label` on the card titled `title`.
const cardButton = (title: string, label = "Subscribe") =>
  [...container.querySelectorAll<HTMLElement>("section")]
    .filter((card) => card.querySelector("h3")?.textContent === title)
    .flatMap((card) => [...card.querySelectorAll("button")])
    .find((candidate) => candidate.textContent === label)!;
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

  it("checks out a card with the root's units for a named entity", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    await show(billingModel({ subscribed: false }), {
      entityId: "org_2",
      units: 4,
    });
    await act(async () => cardButton("Business").click());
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

describe("<Subscription.Root> call to action names (React)", () => {
  it("names each card's call to action with its plan", async () => {
    await show(billingModel({ subscribed: false }));
    // The cards: the innermost sections.
    const cards = [
      ...container.querySelectorAll<HTMLElement>("section"),
    ].filter((section) => !section.querySelector("section"));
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

describe("the cycle the cards start on (React)", () => {
  const proOnly = { plans: ["pro"], showUnitPicker: false };
  const subscribedToPro = (productId: string, interval: string) =>
    billingModel({ subscribedTo: productId, subscribedInterval: interval });
  const proAndTeam = [
    { value: "pro", label: "Pro plans", plans: ["pro"] },
    { value: "team", label: "Team plans", plans: ["team"] },
  ];
  // The checked cycle tab; a group selector's checked tab is left out.
  const selectedTab = () =>
    [...container.querySelectorAll('[data-part="item"][data-state="checked"]')]
      .map((tab) => tab.textContent?.trim())
      .find((text) => text === "Monthly" || text === "Yearly");
  const currentCard = () =>
    [...container.querySelectorAll("section")]
      .find((card) => card.textContent?.includes("Current plan"))
      ?.querySelector("h3")
      ?.textContent?.trim();
  const pick = async (label: string) => {
    await act(async () => {
      [...container.querySelectorAll<HTMLElement>('[data-part="item"]')]
        .find((item) => item.textContent?.trim() === label)!
        .querySelector("input")!
        .click();
    });
  };

  it("starts a yearly subscriber on the yearly tab, on their current card", async () => {
    await show(subscribedToPro("prod_pro_y", "every-year"), proOnly);
    expect(selectedTab()).toBe("Yearly");
    expect(currentCard()).toBe("Pro");
  });

  it("follows a subscription that loads after mount", async () => {
    await show(undefined, proOnly);
    // Rendering the same tree again keeps the root and its state.
    await show(subscribedToPro("prod_pro_y", "every-year"), proOnly);
    expect(selectedTab()).toBe("Yearly");
    expect(currentCard()).toBe("Pro");
  });

  it("keeps the person's pick when the subscription loads after it", async () => {
    await show(billingModel({ subscribed: false }), proOnly);
    expect(selectedTab()).toBe("Monthly");
    await pick("Yearly");
    expect(selectedTab()).toBe("Yearly");
    await show(subscribedToPro("prod_pro_m", "every-month"), proOnly);
    expect(selectedTab()).toBe("Yearly");
  });

  it("comes back to the subscription's cycle after a group without it", async () => {
    const onCycleChange = vi.fn();
    await show(subscribedToPro("prod_pro_y", "every-year"), {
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
    await show(subscribedToPro("prod_pro_y", "every-year"), {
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
    await show(billingModel({ subscribed: false }), {
      groups: proAndTeam,
      showUnitPicker: false,
    });
    await pick("Yearly");
    await pick("Team plans");
    await pick("Pro plans");
    // The clamp to the team group's monthly cycle is stored, as before.
    expect(selectedTab()).toBe("Monthly");
  });

  it("lets an explicit defaultCycle win over the subscription", async () => {
    await show(subscribedToPro("prod_pro_y", "every-year"), {
      ...proOnly,
      defaultCycle: "every-month",
    });
    expect(selectedTab()).toBe("Monthly");
  });

  it("starts monthly without a subscription", async () => {
    await show(billingModel({ subscribed: false }), proOnly);
    expect(selectedTab()).toBe("Monthly");
  });
});

describe("a composed default section (React)", () => {
  // jsdom has no `ResizeObserver`, which the interval selector's indicator uses.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;

  const defaultParts = (
    <>
      <Subscription.ItemHeader>
        <Subscription.ItemTitle />
        <Subscription.ItemBadge />
      </Subscription.ItemHeader>
      <Subscription.ItemPrice />
      <Subscription.ItemPriceCaption />
      <Subscription.ItemActions>
        <Subscription.ItemUnitPicker />
        <Subscription.ItemCTA />
        <Subscription.ItemCancel />
        <Subscription.ItemTrialCaption />
      </Subscription.ItemActions>
      <Subscription.ItemDescription />
    </>
  );
  const html = (element: Element | null) => withoutIds(element!.innerHTML);
  const section = { catalog: sectionCatalog, plans: sectionPlans };

  it.each([true, false])(
    "renders the default section's DOM when renderItem composes the default parts (showUnitPicker: %s)",
    async (showUnitPicker) => {
      await show(billingModel({ subscribed: false }), {
        ...section,
        showUnitPicker,
      });
      const fallback = html(container);
      await act(async () => root.unmount());
      root = createRoot(container);
      await show(billingModel({ subscribed: false }), {
        ...section,
        showUnitPicker,
        renderItem: () => defaultParts,
      });
      expect(html(container)).toBe(fallback);
      // The enterprise card and the trial plan's own grid below are there.
      expect(container.textContent).toContain("Contact sales");
      expect(
        container.querySelectorAll("section section section"),
      ).toHaveLength(4);
    },
  );

  it("gives the default cards, and an item's default parts, the root's classNames", async () => {
    const classNames = {
      price: { suffix: "root-suffix" },
      badge: "root-badge",
    };
    const expectRootClasses = () => {
      const lastClass = (element: Element) =>
        element.className.split(" ").at(-1);
      const spans = [...container.querySelectorAll("section section span")];
      const suffixes = spans.filter((span) => span.textContent === "/mo");
      const badge = spans.find((span) => span.textContent === "Recommended");
      expect(suffixes.length).toBeGreaterThan(0);
      expect(suffixes.map(lastClass)).toEqual(
        suffixes.map(() => "root-suffix"),
      );
      expect(lastClass(badge!)).toBe("root-badge");
    };
    await show(billingModel({ subscribed: false }), { ...section, classNames });
    expectRootClasses();
    await act(async () => root.unmount());
    root = createRoot(container);
    await show(billingModel({ subscribed: false }), {
      catalog: sectionCatalog,
      plans: undefined,
      classNames,
      children: (
        <Subscription.Grid>
          <Subscription.Item planId="pro" />
          <Subscription.Item planId="business" />
        </Subscription.Grid>
      ),
    });
    expectRootClasses();
  });

  it.each([true, false])(
    "renders composed items like default items (showUnitPicker: %s)",
    async (showUnitPicker) => {
      const grid = (parts?: ReactNode) => (
        <>
          <Subscription.Grid>
            <Subscription.Item planId="pro">{parts}</Subscription.Item>
            <Subscription.Item planId="business">{parts}</Subscription.Item>
            <Subscription.Item planId="enterprise">{parts}</Subscription.Item>
          </Subscription.Grid>
          <Subscription.Grid trials>
            <Subscription.Item planId="trial">{parts}</Subscription.Item>
          </Subscription.Grid>
        </>
      );
      const props = {
        catalog: sectionCatalog,
        plans: undefined,
        showUnitPicker,
      };
      await show(billingModel({ subscribed: false }), {
        ...props,
        children: grid(),
      });
      const items = html(container);
      await act(async () => root.unmount());
      root = createRoot(container);
      await show(billingModel({ subscribed: false }), {
        ...props,
        children: grid(defaultParts),
      });
      expect(html(container)).toBe(items);
    },
  );

  it("renders an empty card frame where renderItem returns null", async () => {
    await show(billingModel({ subscribed: false }), {
      ...section,
      renderItem: () => null,
    });
    const cards = [...container.querySelectorAll("section section section")];
    expect(cards).toHaveLength(4);
    for (const card of cards) expect(card.children).toHaveLength(0);
  });

  it("lays out a section composed with Subscription.Grid like the default one", async () => {
    await show(billingModel({ subscribed: false }), section);
    const fallback = html(container.querySelector("section > section"));
    await act(async () => root.unmount());
    root = createRoot(container);
    await show(billingModel({ subscribed: false }), {
      catalog: sectionCatalog,
      plans: undefined,
      children: (
        <>
          <Subscription.Grid>
            <Subscription.Item planId="pro" />
            <Subscription.Item planId="business" />
            <Subscription.Item planId="enterprise" />
          </Subscription.Grid>
          <Subscription.Grid trials>
            <Subscription.Item planId="trial" />
          </Subscription.Grid>
        </>
      ),
    });
    expect(html(container.querySelector("section"))).toBe(fallback);
    // Only the paid grid, where a plan offers a trial, keeps the caption row.
    const reserved = [...container.querySelectorAll("section section")].map(
      (card) => card.querySelector('[data-part="trial-caption"]') != null,
    );
    expect(reserved).toEqual([true, true, true, false]);
  });
});

describe("<Subscription.Root unstyled> (React)", () => {
  const classed = (scope: ParentNode) =>
    [...scope.querySelectorAll("[class]")].filter(
      (element) => element.getAttribute("class") !== "",
    );

  it("renders the scheduled-change banner without built-in classes", async () => {
    await show(billingModel({ cancelAtPeriodEnd: true }), { unstyled: true });
    expect(button("Undo cancellation")).toBeDefined();
    expect(classed(container)).toEqual([]);
  });

  it.each([
    ["cancel", "Cancel subscription", "Yes, cancel"],
    ["switch", "Switch plan", "Confirm switch"],
  ])(
    "renders the %s confirmation without built-in classes",
    async (_, open, confirm) => {
      await show(billingModel(), { unstyled: true });
      await act(async () => button(open)!.click());
      const dialog = button(confirm)!.closest('[data-part="positioner"]')!;
      expect(classed(dialog)).toEqual([]);
      expect(dialog.getAttribute("class") ?? "").toBe("");
    },
  );

  it("renders no built-in class in the grid, the selectors or the cards", async () => {
    // jsdom has no `ResizeObserver`, which the segment group's indicator uses.
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    await show(billingModel({ subscribed: false }), {
      plans: ["team", "business", "pro"],
      unstyled: true,
    });
    // `pro` has two cycles, so the interval selector renders too.
    expect(container.querySelectorAll("h3")).toHaveLength(3);
    expect(
      container.querySelector('[data-scope="segment-group"]'),
    ).not.toBeNull();
    for (const element of container.querySelectorAll("*")) {
      expect(element.getAttribute("class") ?? "").toBe("");
    }
  });
});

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
    await show(billingModel({ subscribed: false }), {
      entityId: "org_2",
      onBeforeCheckout,
    });
    await act(async () => cardButton("Business").click());
    expect(onBeforeCheckout).toHaveBeenCalledWith({
      productId: "prod_business_m",
      units: 1,
      entityId: "org_2",
      expectedEntityId: "user_1",
    });

    await show(billingModel({ subscribed: false }), {
      entityId: "org_3",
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
    await show(billingModel({ subscribed: false }), {
      onBeforeCheckout: () => {
        throw new Error("guard broke");
      },
    });
    const checkout = cardButton("Business");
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

describe("a failed action's message (React)", () => {
  const activate = async (
    error: unknown,
    props: Partial<Parameters<typeof Subscription.Root>[0]> = {},
  ) => {
    convex.mutation.mockRejectedValueOnce(error);
    await show(billingModel({ subscribed: false }), {
      plans: ["no-card-trial", "business"],
      ...props,
    });
    await act(async () => button("Start trial")!.click());
    return container.querySelector<HTMLElement>('[role="alert"]');
  };

  it.each(refusedActivations())(
    "announces a refused activation: $name",
    async ({ error, labels, shown }) => {
      const alert = await activate(error, labels ? { labels } : {});
      expect(alert?.textContent).toBe(shown);
    },
  );

  it("shows a throwing activation guard as a failed activation", async () => {
    await show(billingModel({ subscribed: false }), {
      plans: ["no-card-trial", "business"],
      onBeforePlanActivation: () => Promise.reject(new Error("guard broke")),
    });
    await act(async () => button("Start trial")!.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Activation failed",
    );
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("shows a throwing plan-change guard through the labels", async () => {
    await show(billingModel(), {
      labels: { subscription: { errors: { not_now: "Nicht jetzt" } } },
      onBeforePlanChange: () =>
        Promise.reject(new ConvexError({ code: "not_now", message: "x" })),
    });
    await act(async () => button("Switch plan")!.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Nicht jetzt",
    );
    expect(dialogOpen("Confirm switch")).toBe(false);
  });

  it("announces and scrolls to a second identical failure again", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      // A throwing guard sets the message without clearing it first.
      await show(billingModel({ subscribed: false }), {
        plans: ["no-card-trial", "business"],
        onBeforePlanActivation: () => Promise.reject(new Error("guard broke")),
      });
      await act(async () => button("Start trial")!.click());
      const first = container.querySelector('[role="alert"]');
      await act(async () => button("Start trial")!.click());
      const second = container.querySelector('[role="alert"]');
      expect(second?.textContent).toBe("Activation failed");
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
    const classNames = { actionError: "app-error" };
    let alert = await activate(new Error("network down"), { classNames });
    const classes = alert!.className.split(" ");
    expect(classes.at(-1)).toBe("app-error");
    expect(classes[0]).toMatch(/^creem-base:/);

    await act(async () => root.unmount());
    root = createRoot(container);
    alert = await activate(new Error("network down"), {
      classNames,
      unstyled: true,
    });
    expect(alert!.className).toBe("app-error");
  });
});

describe("a saved checkout in a named-entity root (React)", () => {
  it("resumes when the entity's subscription is outside this root's plans", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m", entityId: "org_2" });
    await show(
      billingModel({ subscribed: false, alsoSubscribedTo: "prod_pro_m" }),
      { entityId: "org_2" },
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ productId: "prod_business_m" }),
    );
  });

  it("judges it against an explicit item's plan after sign-in", async () => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m", entityId: "org_2" });
    await show(
      billingModel({ subscribed: false, alsoSubscribedTo: "prod_pro_m" }),
      {
        entityId: "org_2",
        plans: undefined,
        children: <Subscription.Item planId="business" />,
      },
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ productId: "prod_business_m" }),
    );
  });

  it("refuses it while checkout isn't allowed", async () => {
    pendingCheckout.save({ productId: "prod_business_m", entityId: "org_2" });
    await show(billingModel({ subscribed: false }), {
      entityId: "org_2",
      permissions: { canCheckout: false },
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(convex.action).not.toHaveBeenCalled();
  });

  it.each([
    ["leaves it for another root while its group hides the product", "teams"],
    ["resumes it in the group that shows the product", "business"],
  ])("%s", async (_, group) => {
    convex.action.mockReturnValue(new Promise(() => {}));
    pendingCheckout.save({ productId: "prod_business_m", entityId: "org_2" });
    await show(billingModel({ subscribed: false }), {
      entityId: "org_2",
      plans: undefined,
      groups: [
        { value: "teams", label: "Teams", plans: ["team"] },
        { value: "business", label: "Business", plans: ["business"] },
      ],
      group,
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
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
    await show(billingModel(), { entityId: "org_2" });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(convex.action).not.toHaveBeenCalled();
    expect(pendingCheckout.peek()).toBeNull();
  });
});

describe("card actions without their handler (React)", () => {
  const checkoutOnlyApi = {
    ...billingApi,
    subscriptions: undefined,
    plans: undefined,
  } as unknown as ConnectedBillingApi;

  it("offers no switch to a subscriber when the API can't switch, and sends nothing", async () => {
    await show(billingModel(), {}, checkoutOnlyApi);
    expect(container.textContent).toContain("Business");
    expect(button("Switch plan")).toBeUndefined();
    expect(container.textContent).not.toContain("Subscribe");
    expect(convex.action).not.toHaveBeenCalled();
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("offers a paid switch only with subscriptions.update", async () => {
    const activateOnly = {
      ...billingApi,
      subscriptions: { cancel: "subscriptionsCancel" },
    } as unknown as ConnectedBillingApi;
    await show(billingModel(), {}, activateOnly);
    expect(button("Switch plan")).toBeUndefined();
  });

  it("offers an activation only with plans.activate", async () => {
    const updateOnly = {
      ...billingApi,
      plans: undefined,
    } as unknown as ConnectedBillingApi;
    await show(
      billingModel({ subscribed: false }),
      { plans: ["no-card-trial", "business"] },
      updateOnly,
    );
    expect(button("Start trial")).toBeUndefined();
    expect(button("Subscribe")).toBeDefined();
  });

  it("offers no switch to a subscriber without the permission", async () => {
    await show(billingModel(), {
      permissions: { canChangeSubscription: false },
    });
    expect(button("Switch plan")).toBeUndefined();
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
      model: billingModel({ subscribed: false }),
      props: { onBeforeCheckout: hold },
      start: () => act(async () => cardButton("Business").click()),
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
