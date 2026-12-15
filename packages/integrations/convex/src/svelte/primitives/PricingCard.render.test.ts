// @vitest-environment jsdom
import { flushSync, mount, unmount, type ComponentProps } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import PricingCardFixture from "./PricingCard.test.svelte";
import {
  cardProducts,
  labelsWithTail,
  proPlan,
  rootClassesFor,
  seatsPlan,
} from "../../core/planCard.test.fixtures.js";

type Fixture = ComponentProps<typeof PricingCardFixture>;
type Card = Fixture["card"];

let target: HTMLDivElement | undefined;
let component: ReturnType<typeof mount> | undefined;

afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  target?.remove();
});

const render = async (
  card: Partial<Card>,
  mode: Fixture["mode"],
  part?: string,
  partClass?: string,
) => {
  if (component) await unmount(component);
  target?.remove();
  target = document.createElement("div");
  document.body.append(target);
  component = mount(PricingCardFixture, {
    target,
    props: {
      card: {
        plan: proPlan,
        selectedCycle: "every-month",
        products: cardProducts,
        onCheckout: () => {},
        ...card,
      },
      mode,
      part,
      partClass,
    },
  });
  flushSync();
  // Svelte leaves comment anchors where blocks sit; compare elements only.
  return target.innerHTML.replace(/<!---->/g, "");
};

const offeringTrial: Partial<Card> = {};
const subscribedSeats: Partial<Card> = {
  plan: seatsPlan,
  showUnitPicker: true,
  subscriptionProductId: "prod_seats_m",
  activePlanId: "seats",
  isGroupSubscribed: true,
  subscribedUnits: 3,
  onUpdateUnits: () => {},
  onCancelSubscription: () => {},
};
const checkingOutSeats: Partial<Card> = {
  plan: seatsPlan,
  showUnitPicker: true,
};

const frame = () => target!.querySelector("section")!;

describe("<PricingCard> (Svelte)", () => {
  it.each([
    ["the quantity a part chose", true, 5],
    ["the root's units without one", false, 2],
  ])("checks out %s while the picker is hidden", async (_, choose, units) => {
    const onCheckout = vi.fn();
    await render(
      { plan: seatsPlan, units: 2, showUnitPicker: false, onCheckout },
      "set-units",
    );
    const [setUnits, cta] = [...frame().querySelectorAll("button")];
    if (choose) setUnits.click();
    flushSync();
    cta.click();
    expect(onCheckout).toHaveBeenCalledWith(expect.objectContaining({ units }));
  });

  it.each([true, false])(
    "checks out the root's units once they change after a choice, even back to the same value (picker shown: %s)",
    async (showUnitPicker) => {
      const onCheckout = vi.fn();
      await render(
        { plan: seatsPlan, units: 2, showUnitPicker, onCheckout },
        "set-units",
      );
      const card = component as unknown as {
        setUnits: (value: number) => void;
      };
      frame().querySelector("button")!.click();
      flushSync();
      card.setUnits(4);
      flushSync();
      card.setUnits(2);
      flushSync();
      const buttons = [...frame().querySelectorAll("button")];
      buttons[buttons.length - 1]!.click();
      expect(onCheckout).toHaveBeenCalledWith(
        expect.objectContaining({ units: 2 }),
      );
    },
  );

  it.each([true, false])(
    "checks out a quantity set in the same click (picker shown: %s)",
    async (showUnitPicker) => {
      const onCheckout = vi.fn();
      await render(
        { plan: seatsPlan, units: 2, showUnitPicker, onCheckout },
        "set-units-and-buy",
      );
      frame().querySelector("button")!.click();
      expect(onCheckout).toHaveBeenCalledWith(
        expect.objectContaining({ units: 5 }),
      );
    },
  );

  it.each([
    [
      "throws",
      () => {
        throw new Error("Expected test failure: the checkout threw");
      },
    ],
    [
      "rejects",
      () =>
        Promise.reject(new Error("Expected test failure: the checkout failed")),
    ],
  ])("frees its call to action when the checkout %s", async (_, onCheckout) => {
    await render({ onCheckout }, "default");
    const cta = () => frame().querySelector("button")!;
    cta().click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    flushSync();
    expect(cta().disabled).toBe(false);
    expect(cta().getAttribute("aria-busy")).toBe("false");
  });

  it.each([
    ["a checkout", {}],
    [
      "a paid switch",
      {
        isGroupSubscribed: true,
        subscriptionProductId: "prod_other",
        activePlanId: "other",
        onSwitchPlan: () => {},
      },
    ],
  ])("keeps the click of %s to itself", async (_, card) => {
    const onContainerClick = vi.fn();
    await render(card, "default");
    // Svelte handles the click where it mounted, so the container is above.
    document.body.addEventListener("click", onContainerClick);
    try {
      frame().querySelector("button")!.click();
    } finally {
      document.body.removeEventListener("click", onContainerClick);
    }
    expect(onContainerClick).not.toHaveBeenCalled();
  });

  it("runs no checkout from a custom CTA while checkout isn't allowed", async () => {
    const onCheckout = vi.fn();
    await render({ onCheckout, disableCheckout: true }, "own-cta");
    frame().querySelector("button")!.click();
    expect(onCheckout).not.toHaveBeenCalled();
  });

  it("offers a switch card nothing without a switch handler", async () => {
    await render(
      {
        isGroupSubscribed: true,
        subscriptionProductId: "prod_other",
        activePlanId: "other",
      },
      "default",
    );
    expect(frame().querySelectorAll("button")).toHaveLength(0);
  });

  it.each([
    ["offering a trial", offeringTrial],
    ["subscribed with units", subscribedSeats],
    ["checking out units", checkingOutSeats],
  ])(
    "renders the same DOM as a card composed of its default parts, %s",
    async (_, card) => {
      const fallback = await render(card, "default");
      const composed = await render(card, "composed");
      expect(composed).toBe(fallback);
    },
  );

  it("shows the default card's content", async () => {
    await render({}, "default");
    expect(frame().querySelector("h3")?.textContent?.trim()).toBe("Pro");
    expect(frame().textContent).toContain("Recommended");
    expect(frame().textContent?.replace(/\s+/g, "")).toContain("$30/mo");
    expect(frame().textContent).toContain("Start free trial");
    expect(frame().textContent).toContain("14 days free");
    expect(frame().querySelector("strong")?.textContent).toBe("Basic");
  });

  it("checks out from the call to action", async () => {
    const onCheckout = vi.fn();
    await render({ onCheckout }, "default");
    frame().querySelector("button")!.click();
    expect(onCheckout).toHaveBeenCalledWith({
      plan: proPlan,
      productId: "prod_pro_m",
      units: undefined,
    });
  });

  it("hides the cancel button while units are being changed", async () => {
    await render(subscribedSeats, "default");
    const labels = () =>
      [...frame().querySelectorAll("button")].map((button) =>
        button.textContent?.trim(),
      );
    expect(labels()).toEqual(["Change units", "Cancel subscription"]);
    [...frame().querySelectorAll("button")]
      .find((button) => button.textContent?.trim() === "Change units")!
      .click();
    flushSync();
    // The stepper's buttons have icons, not text.
    expect(labels()).toEqual(["", "", "Cancel", "Update"]);
  });

  it("treats a null label from the app as none", async () => {
    await render({}, "null-label");
    const button = frame().querySelector("button")!;
    expect(button.textContent?.trim()).toBe("Start free trial");
    expect(button.getAttribute("aria-label")).toBe("Start free trial, Pro");
  });

  it.each([
    ["a plain card", { plan: seatsPlan }, []],
    ["the recommended plan", {}, ["data-recommended"]],
    [
      "the recommended plan, unstyled",
      { unstyled: true },
      ["data-recommended"],
    ],
    [
      "the plan the customer has",
      { subscriptionProductId: "prod_pro_m" },
      ["data-recommended", "data-current"],
    ],
    [
      "the plan the customer has, in its trial",
      {
        subscriptionProductId: "prod_pro_m",
        subscriptionStatus: "trialing",
        subscriptionTrialEnd: "2099-01-04T00:00:00.000Z",
      },
      ["data-recommended", "data-current", "data-trial"],
    ],
    [
      "an active app-owned trial",
      {
        plan: {
          planId: "no-card-trial",
          category: "trial",
          billingType: "custom",
          title: "Trial",
        },
        activePlanId: "no-card-trial",
      },
      ["data-current", "data-trial"],
    ],
    [
      "a pending switch's target",
      {
        plan: seatsPlan,
        isGroupSubscribed: true,
        scheduledUpdate: {
          status: "pending",
          targetProductId: "prod_seats_m",
        } as Card["scheduledUpdate"],
      },
      ["data-scheduled"],
    ],
  ] as [string, Partial<Card>, string[]][])(
    "marks the card frame's state: %s",
    async (_, props, expected) => {
      await render(props, "default");
      // An active flag is an empty attribute; an inactive one is absent.
      const names = [
        "data-recommended",
        "data-current",
        "data-trial",
        "data-scheduled",
      ];
      for (const name of names) {
        expect(frame().getAttribute(name), name).toBe(
          expected.includes(name) ? "" : null,
        );
      }
    },
  );

  it("composes parts in another order, with markup of the app's own", async () => {
    await render({}, "reordered");
    expect([...frame().children].map((child) => child.tagName)).toEqual([
      "DIV",
      "P",
      "H3",
      "BUTTON",
    ]);
    expect(frame().querySelector("button")?.textContent?.trim()).toBe(
      "Try Pro",
    );
    // The app's label is the button's whole name.
    expect(frame().querySelector("button")?.hasAttribute("aria-label")).toBe(
      false,
    );
    expect(frame().textContent).not.toContain("Recommended");
  });
});

const parts: {
  name: string;
  card: Partial<Card>;
  select: (frame: HTMLElement) => Element | null;
}[] = [
  { name: "frame", card: offeringTrial, select: (frame) => frame },
  {
    name: "ItemHeader",
    card: offeringTrial,
    select: (f) => f.firstElementChild,
  },
  {
    name: "ItemTitle",
    card: offeringTrial,
    select: (f) => f.querySelector("h3"),
  },
  {
    name: "ItemBadge",
    card: offeringTrial,
    select: (f) => f.querySelector("span"),
  },
  {
    name: "ItemPrice",
    card: offeringTrial,
    select: (f) => f.firstElementChild,
  },
  {
    name: "ItemPrice amount",
    card: offeringTrial,
    select: (f) => f.querySelector("span"),
  },
  {
    name: "ItemPrice interval",
    card: offeringTrial,
    select: (f) => f.querySelectorAll("span")[1] ?? null,
  },
  {
    name: "ItemPrice tail",
    card: { labels: labelsWithTail },
    select: (f) => f.querySelectorAll("span")[2] ?? null,
  },
  {
    name: "ItemPriceCaption",
    card: subscribedSeats,
    select: (f) => f.querySelector("p"),
  },
  {
    name: "ItemActions",
    card: offeringTrial,
    select: (f) => f.firstElementChild,
  },
  {
    name: "ItemUnitPicker",
    card: checkingOutSeats,
    select: (f) => f.firstElementChild,
  },
  {
    name: "ItemUnitPicker row",
    card: checkingOutSeats,
    select: (f) => f.firstElementChild?.firstElementChild ?? null,
  },
  {
    name: "ItemUnitPicker label",
    card: checkingOutSeats,
    select: (f) => f.querySelector("span"),
  },
  {
    name: "ItemUnitPicker stepper",
    card: checkingOutSeats,
    select: (f) =>
      f.firstElementChild?.firstElementChild?.lastElementChild ?? null,
  },
  {
    name: "ItemUnitPicker change",
    card: subscribedSeats,
    select: (f) => f.querySelector("button"),
  },
  {
    name: "ItemCTA",
    card: offeringTrial,
    select: (f) => f.querySelector("button"),
  },
  {
    name: "ItemCancel",
    card: subscribedSeats,
    select: (f) => f.querySelector("button"),
  },
  {
    name: "ItemTrialCaption",
    card: offeringTrial,
    select: (f) => f.querySelector("p"),
  },
  {
    name: "ItemDescription",
    card: offeringTrial,
    select: (f) => f.firstElementChild,
  },
];

const classesOf = (element: Element | null) => {
  expect(element).not.toBeNull();
  return (element!.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
};

describe("card parts (Svelte)", () => {
  it.each(parts)(
    "$name renders its defaults in the base layer",
    async ({ name, card, select }) => {
      await render(card, "part", name, "");
      const classes = classesOf(select(frame()));
      expect(classes.length).toBeGreaterThan(0);
      for (const token of classes.filter((token) => token !== "creem-prose")) {
        expect(token).toMatch(/^(\S+:)?creem-base:/);
      }
    },
  );

  it.each(parts)(
    "$name puts the app's class after its defaults",
    async ({ name, card, select }) => {
      const className = name === "frame" ? "app-part" : undefined;
      await render({ ...card, className }, "part", name, "app-part");
      const classes = classesOf(select(frame()));
      expect(classes.at(-1)).toBe("app-part");
      expect(classes.length).toBeGreaterThan(1);
    },
  );

  it.each(parts)(
    "$name keeps only the app's class when unstyled",
    async ({ name, card, select }) => {
      const className = name === "frame" ? "app-part" : undefined;
      await render(
        { ...card, className, unstyled: true },
        "part",
        name,
        "app-part",
      );
      expect(classesOf(select(frame()))).toEqual(["app-part"]);
    },
  );

  it.each(parts)(
    "$name takes the root's class after its defaults",
    async ({ name, card, select }) => {
      await render({ ...card, classes: rootClassesFor[name] }, "part", name);
      const classes = classesOf(select(frame()));
      expect(classes.at(-1)).toBe("root-part");
      expect(classes.length).toBeGreaterThan(1);
    },
  );

  it.each(parts)(
    "$name's own class replaces the root's",
    async ({ name, card, select }) => {
      const className = name === "frame" ? "app-part" : undefined;
      await render(
        { ...card, className, classes: rootClassesFor[name] },
        "part",
        name,
        "app-part",
      );
      const classes = classesOf(select(frame()));
      expect(classes.at(-1)).toBe("app-part");
      expect(classes).not.toContain("root-part");
    },
  );

  it.each(parts)(
    "$name keeps only the root's class when unstyled",
    async ({ name, card, select }) => {
      await render(
        { ...card, classes: rootClassesFor[name], unstyled: true },
        "part",
        name,
      );
      expect(classesOf(select(frame()))).toEqual(["root-part"]);
    },
  );

  it("gives the change-units flow's buttons the root's classes", async () => {
    await render(
      {
        ...subscribedSeats,
        classes: {
          unitPicker: {
            actions: "root-actions",
            secondary: "root-secondary",
            primary: "root-primary",
          },
        },
      },
      "default",
    );
    frame().querySelector("button")!.click();
    flushSync();
    const update = [...frame().querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Update",
    )!;
    expect(classesOf(update).at(-1)).toBe("root-primary");
    expect(classesOf(update.parentElement).at(-1)).toBe("root-actions");
    expect(classesOf(update.previousElementSibling).at(-1)).toBe(
      "root-secondary",
    );
  });

  it("strips the unit picker's number input when unstyled", async () => {
    await render({ ...checkingOutSeats, unstyled: true }, "composed");
    for (const element of frame().querySelectorAll("*")) {
      expect(element.getAttribute("class") ?? "").not.toContain("creem-base:");
    }
  });
});
