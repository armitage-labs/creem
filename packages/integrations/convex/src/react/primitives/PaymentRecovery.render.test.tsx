// @vitest-environment jsdom
// The payment banners and the recovery button render their defaults in the
// `creem-base:` layer, so an app's class wins, and drop them under `unstyled`.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreemConvexProvider } from "../CreemConvexProvider.js";
import { PaymentRecoveryBanner } from "./PaymentRecoveryBanner.js";
import { PaymentRecoveryButton } from "./PaymentRecoveryButton.js";
import { PaymentWarningBanner } from "./PaymentWarningBanner.js";
import { billingApi } from "../../core/subscriptionRoot.test.fixtures.js";

const convex = vi.hoisted(() => {
  const action = vi.fn();
  return { action, client: { action } };
});

vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useConvex: () => convex.client,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  convex.action.mockReset();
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
      <CreemConvexProvider api={billingApi}>{node}</CreemConvexProvider>,
    );
  });
};

const classesOf = (element: Element | null) => {
  expect(element).not.toBeNull();
  return element!.className.split(/\s+/).filter(Boolean);
};

const inBaseLayer = (classes: string[]) =>
  classes.every((token) => /^(\S+:)?creem-base:/.test(token));

const banners: {
  name: string;
  node: (props: { className?: string; unstyled?: boolean }) => ReactNode;
}[] = [
  {
    name: "PaymentRecoveryBanner",
    node: (props) => (
      <PaymentRecoveryBanner recoveryState="warning" {...props} />
    ),
  },
  {
    name: "PaymentWarningBanner",
    node: (props) => (
      <PaymentWarningBanner payment={{ status: "pending" }} {...props} />
    ),
  },
];

describe("payment banners (React)", () => {
  it.each(banners)(
    "$name renders its defaults in the base layer",
    async ({ node }) => {
      await render(node({}));
      const classes = classesOf(container.firstElementChild);
      expect(classes).toContain("creem-base:px-4");
      expect(classes).toContain("creem-base:bg-warning-surface-subtle");
      expect(inBaseLayer(classes)).toBe(true);
    },
  );

  it.each(banners)(
    "$name puts the app's class after its defaults",
    async ({ node }) => {
      await render(node({ className: "px-0" }));
      const classes = classesOf(container.firstElementChild);
      expect(classes.at(-1)).toBe("px-0");
      expect(inBaseLayer(classes.slice(0, -1))).toBe(true);
    },
  );

  it.each(banners)(
    "$name keeps only the app's class when unstyled",
    async ({ node }) => {
      await render(node({ className: "app-banner", unstyled: true }));
      expect(classesOf(container.firstElementChild)).toEqual(["app-banner"]);
    },
  );

  it("shows the error roles once access is blocked", async () => {
    await render(<PaymentRecoveryBanner recoveryState="blocked" />);
    expect(classesOf(container.firstElementChild)).toContain(
      "creem-base:bg-error-surface-subtle",
    );
  });
});

describe("<PaymentRecoveryButton> (React)", () => {
  const button = () => container.querySelector("button");
  const failToOpen = async () => {
    convex.action.mockRejectedValue(new ConvexError({ code: "other" }));
    await act(async () => button()!.click());
  };

  it("is the primary action, without error colours", async () => {
    await render(<PaymentRecoveryButton />);
    const classes = classesOf(button());
    expect(classes).toContain("creem-base:button-filled");
    expect(classes.some((token) => token.includes("error"))).toBe(false);
    expect(inBaseLayer(classes)).toBe(true);
  });

  it("puts the app's classes after the button's and the message's defaults", async () => {
    await render(
      <PaymentRecoveryButton
        className="app-button"
        errorClassName="app-error"
      />,
    );
    expect(classesOf(button()).at(-1)).toBe("app-button");
    await failToOpen();
    const error = classesOf(container.querySelector('[role="alert"]'));
    expect(error.at(-1)).toBe("app-error");
    expect(error).toContain("creem-base:text-error-foreground-muted");
  });

  it("keeps only the app's classes when unstyled", async () => {
    await render(
      <PaymentRecoveryButton
        unstyled
        className="app-button"
        errorClassName="app-error"
      />,
    );
    expect(classesOf(button())).toEqual(["app-button"]);
    await failToOpen();
    expect(classesOf(container.querySelector('[role="alert"]'))).toEqual([
      "app-error",
    ]);
  });
});
