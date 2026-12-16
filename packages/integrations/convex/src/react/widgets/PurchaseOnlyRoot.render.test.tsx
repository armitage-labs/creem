// @vitest-environment jsdom
import { act, useLayoutEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreemConvexProvider } from "../CreemConvexProvider.js";
import {
  BillingEmail,
  BillingPortal,
  Credits,
  Product,
  Subscription,
} from "./index.js";
import { useSubscriptionItem } from "./subscriptionItemContext.js";
import { ScheduledChangeBanner } from "../primitives/ScheduledChangeBanner.js";
import {
  billingApi,
  billingCatalog,
  billingModel,
} from "../../core/subscriptionRoot.test.fixtures.js";

// jsdom has no `matchMedia`, which the checkout reads for Creem's theme.
window.matchMedia ??= (() => ({
  matches: false,
})) as unknown as typeof matchMedia;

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
  convex.mutation.mockReset();
  convex.useQuery.mockClear();
  convex.state.model = billingModel({ subscribed: false });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const showInRoot = async (child: ReactNode, entityId?: string) => {
  await act(async () => {
    root.render(
      <CreemConvexProvider api={billingApi}>
        <Subscription.Root
          catalog={billingCatalog}
          plans={["team"]}
          entityId={entityId}
        >
          {child}
        </Subscription.Root>
      </CreemConvexProvider>,
    );
  });
  // Some widgets load on a timer after mount (Credits.Root): let it fire, so
  // a load that would happen is seen, and one that must not is ruled out.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};

// Each widget reads or changes the default entity's billing; `shows` is text
// it renders, and `calls` the action it sends on mount, if any.
const widgets: {
  name: string;
  element: ReactNode;
  shows: string;
  calls?: string;
}[] = [
  {
    name: "Product.Root",
    element: (
      <Product.Root>
        <Product.Item productId="prod_business_m" type="one-time" />
      </Product.Root>
    ),
    shows: "Business",
  },
  {
    name: "BillingEmail.Root",
    element: <BillingEmail />,
    shows: "Billing email",
    calls: "customersBillingEmail",
  },
  {
    name: "Credits.Root",
    element: <Credits.Root />,
    shows: "Credit Balance",
    calls: "creditsGetBalance",
  },
  {
    name: "BillingPortal",
    element: <BillingPortal />,
    shows: "Manage billing",
  },
  {
    name: "a composed ScheduledChangeBanner",
    element: (
      <ScheduledChangeBanner
        cancelAtPeriodEnd
        currentPeriodEnd="2026-12-28T00:00:00.000Z"
      />
    ),
    shows: "Cancellation scheduled",
  },
];

describe("billing widgets in a purchase-only root (React)", () => {
  it.each(widgets)(
    "renders no $name and makes no call in a named root",
    async ({ element, shows }) => {
      await showInRoot(element, "org_2");
      expect(container.textContent).not.toContain(shows);
      // The root's own model query is the only query, for the named entity.
      for (const [, args] of convex.useQuery.mock.calls) {
        expect(args).toEqual({ entityId: "org_2" });
      }
      expect(convex.action).not.toHaveBeenCalled();
      expect(convex.mutation).not.toHaveBeenCalled();
    },
  );

  it.each(widgets)(
    "renders $name as before in a default root",
    async ({ element, shows, calls }) => {
      await showInRoot(element);
      expect(container.textContent).toContain(shows);
      if (calls) {
        expect(convex.action).toHaveBeenCalledWith(calls, expect.anything());
      }
    },
  );
});

describe("useSubscriptionItem on the commit that names an entity (React)", () => {
  it("checks out for that entity from a descendant's layout effect", async () => {
    const CheckoutOnCommit = ({ go }: { go: boolean }) => {
      const item = useSubscriptionItem();
      useLayoutEffect(() => {
        if (go) item.onCheckout?.();
      }, [go, item]);
      return null;
    };
    const show = (entityId: string | undefined, go: boolean) =>
      act(async () => {
        root.render(
          <CreemConvexProvider api={billingApi}>
            <Subscription.Root
              catalog={billingCatalog}
              plans={["business"]}
              entityId={entityId}
            >
              <Subscription.Item planId="business">
                <CheckoutOnCommit go={go} />
              </Subscription.Item>
            </Subscription.Root>
          </CreemConvexProvider>,
        );
      });
    await show(undefined, false);
    await show("org_2", true);
    expect(convex.action).toHaveBeenCalledWith(
      "checkoutsCreate",
      expect.objectContaining({
        productId: "prod_business_m",
        entityId: "org_2",
      }),
    );
  });
});
