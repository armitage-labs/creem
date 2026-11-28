// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreemConvexProvider } from "../CreemConvexProvider.js";
import { Subscription } from "./index.js";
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
    await act(async () => button("Yes, cancel")?.click());
    expect(dialogOpen("Yes, cancel")).toBe(false);
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("sends no plan switch from a dialog opened for the default entity", async () => {
    await show(billingModel());
    await act(async () => button("Switch plan")!.click());
    expect(dialogOpen("Confirm switch")).toBe(true);

    await show(billingModel(), { entityId: "org_2" });
    await act(async () => button("Confirm switch")?.click());
    expect(dialogOpen("Confirm switch")).toBe(false);
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("checks out for the entity chosen, even when the root changes during the guard", async () => {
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
    });

    await show(billingModel(), {
      entityId: "org_3",
      layout: "choice",
      onBeforeCheckout,
    });
    await act(async () => release(true));
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({ entityId: "org_2" }),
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
