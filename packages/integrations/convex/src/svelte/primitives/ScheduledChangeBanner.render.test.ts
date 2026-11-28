// @vitest-environment jsdom
import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import ScheduledChangeBanner from "./ScheduledChangeBanner.svelte";
import {
  CREEM_CONVEX_CONTEXT_KEY,
  type CreemConvexContextValue,
} from "../creemConvexContext.js";
import { billingApi } from "../../core/subscriptionRoot.test.fixtures.js";

const convex = vi.hoisted(() => {
  const mutation = vi.fn();
  return { mutation, client: { mutation } };
});

vi.mock("convex-svelte", () => ({
  useQuery: () => ({ data: undefined }),
  useConvexClient: () => convex.client,
}));

let component: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;

afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  target?.remove();
  convex.mutation.mockReset();
});

const show = (props: Record<string, unknown>) => {
  target = document.createElement("div");
  document.body.append(target);
  const provider: CreemConvexContextValue = { api: billingApi };
  component = mount(ScheduledChangeBanner, {
    target,
    props: {
      cancelAtPeriodEnd: true,
      currentPeriodEnd: "2026-12-28T00:00:00.000Z",
      ...props,
    },
    context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
  });
  flushSync();
};

const undo = () =>
  [...target.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === "Undo cancellation",
  );

describe("<ScheduledChangeBanner> in a provider (Svelte)", () => {
  it("derives the resume handler without a subscriptionId", () => {
    show({});
    undo()!.click();
    expect(convex.mutation).toHaveBeenCalledWith("subscriptionsResume", {});
  });

  it("shows only the handlers it was given when deriveHandlers is off", () => {
    show({ deriveHandlers: false });
    expect(undo()).toBeUndefined();
  });
});
