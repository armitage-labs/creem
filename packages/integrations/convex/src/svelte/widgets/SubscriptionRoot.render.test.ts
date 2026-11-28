// @vitest-environment jsdom
import { flushSync, mount, tick, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SubscriptionRoot from "./SubscriptionRoot.svelte";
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
  const state = { model: null as unknown, queryArgs: [] as unknown[] };
  const action = vi.fn();
  const mutation = vi.fn();
  return { state, action, mutation, client: { action, mutation } };
});

vi.mock("convex-svelte", () => ({
  useQuery: (_ref: unknown, args: () => unknown) => {
    convex.state.queryArgs.push(args());
    return { data: convex.state.model };
  },
  useConvexClient: () => convex.client,
}));

let component: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;

beforeEach(() => {
  convex.action.mockReset();
  convex.mutation.mockReset();
  convex.state.queryArgs = [];
});

afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  target?.remove();
});

const show = (
  model: ConnectedBillingModel,
  props: Record<string, unknown> = {},
) => {
  convex.state.model = model;
  target = document.createElement("div");
  document.body.append(target);
  const provider: CreemConvexContextValue = { api: billingApi };
  component = mount(SubscriptionRoot, {
    target,
    props: {
      catalog: billingCatalog,
      plans: ["team", "business"],
      showUnitPicker: true,
      ...props,
    },
    context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
  });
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
