// @vitest-environment jsdom
// Every billing widget shows a refused call through the app's labels: the
// label of the error's code, or the `entityChanged` label.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreemConvexProvider } from "../CreemConvexProvider.js";
import { BillingHistory, BillingPortal, Credits, Product } from "./index.js";
import { PaymentRecoveryButton } from "../primitives/PaymentRecoveryButton.js";
import { mergeBillingLabels } from "../../core/i18n.js";
import {
  billingApi,
  billingModel,
} from "../../core/subscriptionRoot.test.fixtures.js";
import type { ConnectedBillingApi } from "./types.js";

// jsdom has no `matchMedia`, which a checkout reads for Creem's theme.
window.matchMedia ??= (() => ({
  matches: false,
})) as unknown as typeof matchMedia;

const convex = vi.hoisted(() => {
  const state = { model: null as unknown };
  const action = vi.fn();
  const mutation = vi.fn();
  return { state, action, mutation, client: { action, mutation } };
});

vi.mock("convex/react", () => ({
  useQuery: () => convex.state.model,
  useConvex: () => convex.client,
}));

const labels = {
  subscription: {
    errors: {
      not_allowed: "Nicht erlaubt",
      "shared-customer": "Geteiltes Kundenkonto",
    },
    entityChanged: "Die Organisation hat gewechselt",
  },
};
const api = {
  ...billingApi,
  transactions: { search: "transactionsSearch" },
} as unknown as ConnectedBillingApi;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  convex.action.mockReset();
  convex.state.model = billingModel({ subscribed: false });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const render = async (node: ReactNode) => {
  await act(async () => {
    root.render(
      <CreemConvexProvider api={api} i18n={{ labels }}>
        {node}
      </CreemConvexProvider>,
    );
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};

const clickFirstButton = () =>
  act(async () =>
    [...container.querySelectorAll("button")]
      .find((candidate) => !candidate.disabled)!
      .click(),
  );

/** Each widget, and how to make it call the refusing action. */
const widgets: {
  name: string;
  node: ReactNode;
  act?: () => Promise<void>;
  message: () => string | null | undefined;
}[] = [
  {
    name: "Product.Root",
    node: (
      <Product.Root>
        <Product.Item productId="prod_business_m" type="one-time" />
      </Product.Root>
    ),
    act: clickFirstButton,
    message: () => container.querySelector('[role="alert"]')?.textContent,
  },
  {
    name: "BillingPortal",
    node: <BillingPortal />,
    act: clickFirstButton,
    message: () => container.querySelector('[role="alert"]')?.textContent,
  },
  {
    name: "PaymentRecoveryButton",
    node: <PaymentRecoveryButton labels={mergeBillingLabels(labels)} />,
    act: clickFirstButton,
    message: () => container.querySelector('[role="alert"]')?.textContent,
  },
  {
    name: "BillingHistory",
    node: <BillingHistory />,
    message: () => container.querySelector('[role="alert"]')?.textContent,
  },
  {
    name: "Credits",
    node: (
      <Credits.Root>
        <Credits.Error className="credits-error" />
      </Credits.Root>
    ),
    message: () => {
      const box = container.querySelector('[role="alert"]');
      // Its class replaces the defaults.
      expect(box?.className).toBe("credits-error");
      return box?.textContent;
    },
  },
];

describe("a refused call in every billing widget (React)", () => {
  it.each(widgets)(
    "$name shows the label of the error's code",
    async ({ node, act: start, message }) => {
      convex.action.mockRejectedValue(
        new ConvexError({ code: "not_allowed", message: "server text" }),
      );
      await render(node);
      await start?.();
      expect(message()).toBe("Nicht erlaubt");
    },
  );

  it.each(
    widgets.filter(({ name }) =>
      ["BillingPortal", "PaymentRecoveryButton"].includes(name),
    ),
  )(
    "$name lets errors['shared-customer'] replace portal.sharedCustomer",
    async ({ node, act: start, message }) => {
      convex.action.mockRejectedValue(
        new ConvexError({ code: "shared-customer", message: "server text" }),
      );
      await render(node);
      await start?.();
      expect(message()).toBe("Geteiltes Kundenkonto");
    },
  );

  it.each(widgets)(
    "$name shows the entityChanged label",
    async ({ node, act: start, message }) => {
      convex.action.mockRejectedValue(
        new ConvexError({ code: "entity-changed", message: "server text" }),
      );
      await render(node);
      await start?.();
      expect(message()).toBe("Die Organisation hat gewechselt");
    },
  );
});
