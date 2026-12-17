// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PricingCard, type PricingCardProps } from "./PricingCard.js";
import { Subscription, useSubscriptionItem } from "../widgets/index.js";
import {
  cardProducts,
  labelsWithTail,
  proPlan,
  rootClassesFor,
  seatsPlan,
} from "../../core/planCard.test.fixtures.js";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const render = async (
  props: Partial<PricingCardProps>,
  children?: ReactNode,
) => {
  await act(async () => {
    root.render(
      <PricingCard
        plan={proPlan}
        selectedCycle="every-month"
        products={cardProducts}
        onCheckout={() => {}}
        {...props}
      >
        {children}
      </PricingCard>,
    );
  });
  return container.innerHTML;
};

/** The default parts, listed as an app composes them. */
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

// The states each part shows something in.
const offeringTrial: Partial<PricingCardProps> = {};
const subscribedSeats: Partial<PricingCardProps> = {
  plan: seatsPlan,
  showUnitPicker: true,
  subscriptionProductId: "prod_seats_m",
  activePlanId: "seats",
  isGroupSubscribed: true,
  subscribedUnits: 3,
  onUpdateUnits: () => {},
  onCancelSubscription: () => {},
};
const checkingOutSeats: Partial<PricingCardProps> = {
  plan: seatsPlan,
  showUnitPicker: true,
};

/** A call to action of the app's own, running the card's action. */
const OwnCta = () => {
  const { runAction, onCheckout } = useSubscriptionItem();
  return (
    <button
      type="button"
      onClick={() => {
        void runAction?.();
        void onCheckout?.();
      }}
    >
      Own CTA
    </button>
  );
};

/** A quantity control of the app's own. */
const SetUnits = () => {
  const { setCheckoutUnits } = useSubscriptionItem();
  return (
    <button type="button" onClick={() => setCheckoutUnits(5)}>
      Five seats
    </button>
  );
};

/** Sets a quantity and checks out in one click. */
const SetUnitsAndBuy = () => {
  const { setCheckoutUnits, runAction } = useSubscriptionItem();
  return (
    <button
      type="button"
      onClick={() => {
        setCheckoutUnits(5);
        void runAction?.();
      }}
    >
      Buy five seats
    </button>
  );
};

describe("<PricingCard> (React)", () => {
  it.each([true, false])(
    "checks out a quantity set in the same click (picker shown: %s)",
    async (showUnitPicker) => {
      const onCheckout = vi.fn();
      await render(
        { plan: seatsPlan, units: 2, showUnitPicker, onCheckout },
        <SetUnitsAndBuy />,
      );
      await act(async () =>
        container.querySelector<HTMLButtonElement>("button")!.click(),
      );
      expect(onCheckout).toHaveBeenCalledWith(
        expect.objectContaining({ units: 5 }),
      );
    },
  );

  it.each([
    ["the quantity a part chose", true, 5],
    ["the root's units without one", false, 2],
  ])("checks out %s while the picker is hidden", async (_, choose, units) => {
    const onCheckout = vi.fn();
    await render(
      { plan: seatsPlan, units: 2, showUnitPicker: false, onCheckout },
      <>
        <SetUnits />
        <Subscription.ItemCTA />
      </>,
    );
    const buttons = () => [...container.querySelectorAll("button")];
    if (choose) await act(async () => buttons()[0]!.click());
    await act(async () => buttons()[1]!.click());
    expect(onCheckout).toHaveBeenCalledWith(expect.objectContaining({ units }));
  });

  it.each([true, false])(
    "checks out the root's units once they change after a choice, even back to the same value (picker shown: %s)",
    async (showUnitPicker) => {
      const onCheckout = vi.fn();
      const parts = (
        <>
          <SetUnits />
          <Subscription.ItemCTA />
        </>
      );
      const props = { plan: seatsPlan, showUnitPicker, onCheckout };
      await render({ ...props, units: 2 }, parts);
      await act(async () =>
        container.querySelector<HTMLButtonElement>("button")!.click(),
      );
      await render({ ...props, units: 4 }, parts);
      await render({ ...props, units: 2 }, parts);
      const buttons = [...container.querySelectorAll("button")];
      await act(async () => buttons[buttons.length - 1]!.click());
      expect(onCheckout).toHaveBeenCalledWith(
        expect.objectContaining({ units: 2 }),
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
    await render({ onCheckout });
    const cta = () => container.querySelector<HTMLButtonElement>("button")!;
    await act(async () => cta().click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(cta().disabled).toBe(false);
    expect(cta().getAttribute("aria-busy")).toBe("false");
  });

  it("runs no checkout from a custom CTA while checkout isn't allowed", async () => {
    const onCheckout = vi.fn();
    await render({ onCheckout, disableCheckout: true }, <OwnCta />);
    await act(async () =>
      container.querySelector<HTMLButtonElement>("button")!.click(),
    );
    expect(onCheckout).not.toHaveBeenCalled();
  });

  it("offers a switch card nothing without a switch handler", async () => {
    const onCheckout = vi.fn();
    await render({
      onCheckout,
      isGroupSubscribed: true,
      subscriptionProductId: "prod_other",
      activePlanId: "other",
    });
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  it.each([
    ["offering a trial", offeringTrial],
    ["subscribed with units", subscribedSeats],
    ["checking out units", checkingOutSeats],
  ])(
    "renders the same DOM as a card composed of its default parts, %s",
    async (_, props) => {
      const fallback = await render(props);
      const composed = await render(props, defaultParts);
      expect(composed).toBe(fallback);
    },
  );

  it("renders an empty card for null children, the default parts without any", async () => {
    await render({}, null);
    expect(container.querySelector("section")!.children).toHaveLength(0);
    await render({});
    expect(container.querySelector("h3")?.textContent).toBe("Pro");
  });

  it("shows the default card's content", async () => {
    await render({});
    expect(container.querySelector("h3")?.textContent).toBe("Pro");
    expect(container.textContent).toContain("Recommended");
    expect(container.textContent).toContain("$30/mo");
    expect(container.textContent).toContain("Start free trial");
    expect(container.textContent).toContain("14 days free");
    expect(container.querySelector("strong")?.textContent).toBe("Basic");
  });

  it("checks out from the call to action", async () => {
    const onCheckout = vi.fn();
    await render({ onCheckout });
    await act(async () =>
      container.querySelector<HTMLButtonElement>("button")!.click(),
    );
    expect(onCheckout).toHaveBeenCalledWith({
      plan: proPlan,
      productId: "prod_pro_m",
      units: undefined,
    });
  });

  it("hides the cancel button while units are being changed", async () => {
    await render(subscribedSeats);
    const labels = () =>
      [...container.querySelectorAll("button")].map(
        (button) => button.textContent,
      );
    expect(labels()).toEqual(["Change units", "Cancel subscription"]);
    await act(async () =>
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent === "Change units")!
        .click(),
    );
    // The stepper's buttons have icons, not text.
    expect(labels()).toEqual(["", "", "Cancel", "Update"]);
  });

  it("treats a null label from the app as none", async () => {
    // A JavaScript app passing a missing label as null.
    await render(
      {},
      <Subscription.ItemCTA checkoutLabel={null as unknown as string} />,
    );
    const button = container.querySelector("button")!;
    expect(button.textContent).toBe("Start free trial");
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
        } as PricingCardProps["scheduledUpdate"],
      },
      ["data-scheduled"],
    ],
  ] as [string, Partial<PricingCardProps>, string[]][])(
    "marks the card frame's state: %s",
    async (_, props, expected) => {
      await render(props);
      // An active flag is an empty attribute; an inactive one is absent.
      const names = [
        "data-recommended",
        "data-current",
        "data-trial",
        "data-scheduled",
      ];
      for (const name of names) {
        expect(
          container.querySelector("section")!.getAttribute(name),
          name,
        ).toBe(expected.includes(name) ? "" : null);
      }
    },
  );

  it("composes parts in another order, with markup of the app's own", async () => {
    await render(
      {},
      <>
        <Subscription.ItemPrice />
        <p data-testid="own">Billed monthly</p>
        <Subscription.ItemTitle />
        <Subscription.ItemCTA checkoutLabel="Try Pro" />
      </>,
    );
    const frame = container.querySelector("section")!;
    expect([...frame.children].map((child) => child.tagName)).toEqual([
      "DIV",
      "P",
      "H3",
      "BUTTON",
    ]);
    expect(frame.querySelector("button")?.textContent).toBe("Try Pro");
    // The app's label is the button's whole name.
    expect(frame.querySelector("button")?.hasAttribute("aria-label")).toBe(
      false,
    );
    expect(frame.textContent).not.toContain("Recommended");
  });
});

/** Every part of the card, the state it renders in, and the element it styles. */
const parts: {
  name: string;
  props: Partial<PricingCardProps>;
  part: (className: string | undefined) => ReactNode;
  select: (frame: HTMLElement) => Element | null;
}[] = [
  {
    name: "frame",
    props: offeringTrial,
    part: () => <Subscription.ItemTitle />,
    select: (frame) => frame,
  },
  {
    name: "ItemHeader",
    props: offeringTrial,
    part: (className) => <Subscription.ItemHeader className={className} />,
    select: (frame) => frame.firstElementChild,
  },
  {
    name: "ItemTitle",
    props: offeringTrial,
    part: (className) => <Subscription.ItemTitle className={className} />,
    select: (frame) => frame.querySelector("h3"),
  },
  {
    name: "ItemBadge",
    props: offeringTrial,
    part: (className) => <Subscription.ItemBadge className={className} />,
    select: (frame) => frame.querySelector("span"),
  },
  {
    name: "ItemPrice",
    props: offeringTrial,
    part: (className) => <Subscription.ItemPrice className={className} />,
    select: (frame) => frame.firstElementChild,
  },
  {
    name: "ItemPrice amount",
    props: offeringTrial,
    part: (className) => <Subscription.ItemPrice mainClassName={className} />,
    select: (frame) => frame.querySelector("span"),
  },
  {
    name: "ItemPrice interval",
    props: offeringTrial,
    part: (className) => <Subscription.ItemPrice suffixClassName={className} />,
    select: (frame) => frame.querySelectorAll("span")[1] ?? null,
  },
  {
    name: "ItemPrice tail",
    props: { labels: labelsWithTail },
    part: (className) => <Subscription.ItemPrice tailClassName={className} />,
    select: (frame) => frame.querySelectorAll("span")[2] ?? null,
  },
  {
    name: "ItemPriceCaption",
    props: subscribedSeats,
    part: (className) => (
      <Subscription.ItemPriceCaption className={className} />
    ),
    select: (frame) => frame.querySelector("p"),
  },
  {
    name: "ItemActions",
    props: offeringTrial,
    part: (className) => <Subscription.ItemActions className={className} />,
    select: (frame) => frame.firstElementChild,
  },
  {
    name: "ItemUnitPicker",
    props: checkingOutSeats,
    part: (className) => <Subscription.ItemUnitPicker className={className} />,
    select: (frame) => frame.firstElementChild,
  },
  {
    name: "ItemUnitPicker row",
    props: checkingOutSeats,
    part: (className) => (
      <Subscription.ItemUnitPicker rowClassName={className} />
    ),
    select: (frame) => frame.firstElementChild?.firstElementChild ?? null,
  },
  {
    name: "ItemUnitPicker label",
    props: checkingOutSeats,
    part: (className) => (
      <Subscription.ItemUnitPicker labelClassName={className} />
    ),
    select: (frame) => frame.querySelector("span"),
  },
  {
    name: "ItemUnitPicker stepper",
    props: checkingOutSeats,
    part: (className) => (
      <Subscription.ItemUnitPicker numberInputClassName={className} />
    ),
    select: (frame) =>
      frame.firstElementChild?.firstElementChild?.lastElementChild ?? null,
  },
  {
    name: "ItemUnitPicker change",
    props: subscribedSeats,
    part: (className) => (
      <Subscription.ItemUnitPicker secondaryClassName={className} />
    ),
    select: (frame) => frame.querySelector("button"),
  },
  {
    name: "ItemCTA",
    props: offeringTrial,
    part: (className) => <Subscription.ItemCTA className={className} />,
    select: (frame) => frame.querySelector("button"),
  },
  {
    name: "ItemCancel",
    props: subscribedSeats,
    part: (className) => <Subscription.ItemCancel className={className} />,
    select: (frame) => frame.querySelector("button"),
  },
  {
    name: "ItemTrialCaption",
    props: offeringTrial,
    part: (className) => (
      <Subscription.ItemTrialCaption className={className} />
    ),
    select: (frame) => frame.querySelector("p"),
  },
  {
    name: "ItemDescription",
    props: offeringTrial,
    part: (className) => <Subscription.ItemDescription className={className} />,
    select: (frame) => frame.firstElementChild,
  },
];

const classesOf = (element: Element | null) => {
  expect(element).not.toBeNull();
  return element!.className.split(/\s+/).filter(Boolean);
};

describe("card parts (React)", () => {
  it.each(parts)(
    "$name renders its defaults in the base layer",
    async ({ props, part, select }) => {
      await render(props, part(""));
      const classes = classesOf(select(container.querySelector("section")!));
      expect(classes.length).toBeGreaterThan(0);
      for (const token of classes.filter((token) => token !== "creem-prose")) {
        expect(token).toMatch(/^(\S+:)?creem-base:/);
      }
    },
  );

  it.each(parts)(
    "$name puts the app's class after its defaults",
    async ({ name, props, part, select }) => {
      const frameClass = name === "frame" ? "app-part" : undefined;
      await render({ ...props, className: frameClass }, part("app-part"));
      const classes = classesOf(select(container.querySelector("section")!));
      expect(classes.at(-1)).toBe("app-part");
      expect(classes.length).toBeGreaterThan(1);
    },
  );

  it.each(parts)(
    "$name keeps only the app's class when unstyled",
    async ({ name, props, part, select }) => {
      const frameClass = name === "frame" ? "app-part" : undefined;
      await render(
        { ...props, className: frameClass, unstyled: true },
        part("app-part"),
      );
      expect(classesOf(select(container.querySelector("section")!))).toEqual([
        "app-part",
      ]);
    },
  );

  it.each(parts)(
    "$name takes the root's class after its defaults",
    async ({ name, props, part, select }) => {
      await render(
        { ...props, classNames: rootClassesFor[name] },
        part(undefined),
      );
      const classes = classesOf(select(container.querySelector("section")!));
      expect(classes.at(-1)).toBe("root-part");
      expect(classes.length).toBeGreaterThan(1);
    },
  );

  it.each(parts)(
    "$name's own class replaces the root's",
    async ({ name, props, part, select }) => {
      const frameClass = name === "frame" ? "app-part" : undefined;
      await render(
        { ...props, className: frameClass, classNames: rootClassesFor[name] },
        part("app-part"),
      );
      const classes = classesOf(select(container.querySelector("section")!));
      expect(classes.at(-1)).toBe("app-part");
      expect(classes).not.toContain("root-part");
    },
  );

  it.each(parts)(
    "$name keeps only the root's class when unstyled",
    async ({ name, props, part, select }) => {
      await render(
        { ...props, classNames: rootClassesFor[name], unstyled: true },
        part(undefined),
      );
      expect(classesOf(select(container.querySelector("section")!))).toEqual([
        "root-part",
      ]);
    },
  );

  it("gives the change-units flow's buttons the root's classes", async () => {
    await render(
      {
        ...subscribedSeats,
        classNames: {
          unitPicker: {
            actions: "root-actions",
            secondary: "root-secondary",
            primary: "root-primary",
          },
        },
      },
      undefined,
    );
    await act(async () =>
      container.querySelector<HTMLButtonElement>("button")!.click(),
    );
    const update = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Update",
    )!;
    expect(classesOf(update).at(-1)).toBe("root-primary");
    expect(classesOf(update.parentElement).at(-1)).toBe("root-actions");
    expect(classesOf(update.previousElementSibling).at(-1)).toBe(
      "root-secondary",
    );
  });

  it("strips the unit picker's number input when unstyled", async () => {
    await render({ ...checkingOutSeats, unstyled: true }, defaultParts);
    for (const element of container.querySelectorAll("section *")) {
      expect(element.getAttribute("class") ?? "").not.toContain("creem-base:");
    }
  });
});
