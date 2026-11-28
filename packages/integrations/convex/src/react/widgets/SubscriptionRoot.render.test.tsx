// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreemConvexProvider } from "../CreemConvexProvider.js";
import { Subscription } from "./index.js";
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
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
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
