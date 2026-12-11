// @vitest-environment jsdom
// The payment banners and the recovery button render their defaults in the
// `creem-base:` layer, so an app's class wins, and drop them under `unstyled`.
import { flushSync, mount, tick, unmount, type Component } from "svelte";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PaymentRecoveryBanner from "./PaymentRecoveryBanner.svelte";
import PaymentRecoveryButton from "./PaymentRecoveryButton.svelte";
import PaymentWarningBanner from "./PaymentWarningBanner.svelte";
import {
  CREEM_CONVEX_CONTEXT_KEY,
  type CreemConvexContextValue,
} from "../creemConvexContext.js";
import { billingApi } from "../../core/subscriptionRoot.test.fixtures.js";

const convex = vi.hoisted(() => {
  const action = vi.fn();
  return { action, client: { action } };
});

vi.mock("convex-svelte", () => ({
  useQuery: () => ({ data: undefined }),
  useConvexClient: () => convex.client,
}));

let target: HTMLDivElement;
let component: ReturnType<typeof mount> | undefined;

beforeEach(() => {
  convex.action.mockReset();
});

afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  target?.remove();
});

const render = (widget: Component<never>, props: Record<string, unknown>) => {
  target = document.createElement("div");
  document.body.append(target);
  const provider: CreemConvexContextValue = { api: billingApi };
  component = mount(widget as Component<Record<string, unknown>>, {
    target,
    props,
    context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
  });
  flushSync();
};

const classesOf = (element: Element | null) => {
  expect(element).not.toBeNull();
  return element!.className.split(/\s+/).filter(Boolean);
};

const inBaseLayer = (classes: string[]) =>
  classes.every((token) => /^(\S+:)?creem-base:/.test(token));

// The recovery banner takes `class`, the payment warning banner `className`.
const banners: {
  name: string;
  widget: Component<never>;
  props: Record<string, unknown>;
  classProp: string;
}[] = [
  {
    name: "PaymentRecoveryBanner",
    widget: PaymentRecoveryBanner as Component<never>,
    props: { recoveryState: "warning" },
    classProp: "class",
  },
  {
    name: "PaymentWarningBanner",
    widget: PaymentWarningBanner as Component<never>,
    props: { payment: { status: "pending" } },
    classProp: "className",
  },
];

describe("payment banners (Svelte)", () => {
  it.each(banners)(
    "$name renders its defaults in the base layer",
    ({ widget, props }) => {
      render(widget, props);
      const classes = classesOf(target.firstElementChild);
      expect(classes).toContain("creem-base:px-4");
      expect(classes).toContain("creem-base:bg-warning-surface-subtle");
      expect(inBaseLayer(classes)).toBe(true);
    },
  );

  it.each(banners)(
    "$name puts the app's class after its defaults",
    ({ widget, props, classProp }) => {
      render(widget, { ...props, [classProp]: "px-0" });
      const classes = classesOf(target.firstElementChild);
      expect(classes.at(-1)).toBe("px-0");
      expect(inBaseLayer(classes.slice(0, -1))).toBe(true);
    },
  );

  it.each(banners)(
    "$name keeps only the app's class when unstyled",
    ({ widget, props, classProp }) => {
      render(widget, { ...props, [classProp]: "app-banner", unstyled: true });
      expect(classesOf(target.firstElementChild)).toEqual(["app-banner"]);
    },
  );

  it("shows the error roles once access is blocked", () => {
    render(PaymentRecoveryBanner as Component<never>, {
      recoveryState: "blocked",
    });
    expect(classesOf(target.firstElementChild)).toContain(
      "creem-base:bg-error-surface-subtle",
    );
  });
});

describe("<PaymentRecoveryButton> (Svelte)", () => {
  const button = () => target.querySelector("button");
  const failToOpen = async () => {
    convex.action.mockRejectedValue(new ConvexError({ code: "other" }));
    button()!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await tick();
    flushSync();
  };
  const widget = PaymentRecoveryButton as Component<never>;

  it("is the primary action, without error colours", () => {
    render(widget, {});
    const classes = classesOf(button());
    expect(classes).toContain("creem-base:button-filled");
    expect(classes.some((token) => token.includes("error"))).toBe(false);
    expect(inBaseLayer(classes)).toBe(true);
  });

  it("puts the app's classes after the button's and the message's defaults", async () => {
    render(widget, { class: "app-button", errorClass: "app-error" });
    expect(classesOf(button()).at(-1)).toBe("app-button");
    await failToOpen();
    const error = classesOf(target.querySelector('[role="alert"]'));
    expect(error.at(-1)).toBe("app-error");
    expect(error).toContain("creem-base:text-error-foreground-muted");
  });

  it("keeps only the app's classes when unstyled", async () => {
    render(widget, {
      unstyled: true,
      class: "app-button",
      errorClass: "app-error",
    });
    expect(classesOf(button())).toEqual(["app-button"]);
    await failToOpen();
    expect(classesOf(target.querySelector('[role="alert"]'))).toEqual([
      "app-error",
    ]);
  });
});
