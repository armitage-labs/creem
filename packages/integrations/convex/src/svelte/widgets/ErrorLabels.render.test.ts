// @vitest-environment jsdom
// Every billing widget shows a refused call through the app's labels: the
// label of the error's code, or the `entityChanged` label.
import { flushSync, mount, tick, unmount } from "svelte";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ErrorLabels from "./ErrorLabels.test.svelte";
import {
  CREEM_CONVEX_CONTEXT_KEY,
  type CreemConvexContextValue,
} from "../creemConvexContext.js";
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

vi.mock("convex-svelte", () => ({
  useQuery: () => ({ data: convex.state.model, error: undefined }),
  useConvexClient: () => convex.client,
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

let target: HTMLDivElement;
let component: ReturnType<typeof mount> | undefined;

beforeEach(() => {
  convex.action.mockReset();
  convex.state.model = billingModel({ subscribed: false });
});

afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  target?.remove();
});

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  flushSync();
};

const render = async (widget: string) => {
  target = document.createElement("div");
  document.body.append(target);
  const provider: CreemConvexContextValue = { api, i18n: { labels } };
  component = mount(ErrorLabels, {
    target,
    props: { widget, labels: mergeBillingLabels(labels) },
    context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
  });
  flushSync();
  await settle();
};

const clickFirstButton = async () => {
  [...target.querySelectorAll("button")]
    .find((candidate) => !candidate.disabled)!
    .click();
  await settle();
};
const alertText = () =>
  target.querySelector('[role="alert"]')?.textContent?.trim();

const widgets: {
  name: string;
  start?: () => Promise<void>;
  message: () => string | undefined;
}[] = [
  { name: "Product.Root", start: clickFirstButton, message: alertText },
  { name: "BillingPortal", start: clickFirstButton, message: alertText },
  {
    name: "PaymentRecoveryButton",
    start: clickFirstButton,
    message: alertText,
  },
  { name: "BillingHistory", message: alertText },
  {
    name: "Credits",
    message: () => {
      const box = target.querySelector('[role="alert"]');
      // Its class replaces the defaults.
      expect(box?.getAttribute("class")).toBe("credits-error");
      return box?.textContent?.trim();
    },
  },
];

describe("a refused call in every billing widget (Svelte)", () => {
  it.each(widgets)(
    "$name shows the label of the error's code",
    async ({ name, start, message }) => {
      convex.action.mockRejectedValue(
        new ConvexError({ code: "not_allowed", message: "server text" }),
      );
      await render(name);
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
    async ({ name, start, message }) => {
      convex.action.mockRejectedValue(
        new ConvexError({ code: "shared-customer", message: "server text" }),
      );
      await render(name);
      await start?.();
      expect(message()).toBe("Geteiltes Kundenkonto");
    },
  );

  it.each(widgets)(
    "$name shows the entityChanged label",
    async ({ name, start, message }) => {
      convex.action.mockRejectedValue(
        new ConvexError({ code: "entity-changed", message: "server text" }),
      );
      await render(name);
      await start?.();
      expect(message()).toBe("Die Organisation hat gewechselt");
    },
  );
});
