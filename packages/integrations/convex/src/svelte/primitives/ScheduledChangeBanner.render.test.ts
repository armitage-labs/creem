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

const button = (label: string) =>
  [...target.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
const undo = () => button("Undo cancellation");

// Inside a Subscription.Root it follows the root: SubscriptionRoot.render.test.ts.
describe("<ScheduledChangeBanner> in a provider, outside a root (Svelte)", () => {
  // Shown from explicit props alone, it knows no entity, so a derived resume
  // would act on whichever entity the resolver picks when it's sent.
  it("derives no resume from explicit props without a subscriptionId", () => {
    show({});
    expect(undo()).toBeUndefined();
    expect(target.textContent).toContain("Cancellation scheduled");
  });

  it("derives no undo from an explicit scheduled update without a subscriptionId", () => {
    show({
      cancelAtPeriodEnd: false,
      scheduledUpdate: { effectiveAt: "2026-12-28T00:00:00.000Z" },
      scheduledUpdateLabel: "Pro",
    });
    expect(button("Undo change")).toBeUndefined();
    expect(target.textContent).toContain("Plan change scheduled");
  });

  it("derives the resume handler for a subscriptionId", () => {
    show({ subscriptionId: "sub_1" });
    undo()!.click();
    expect(convex.mutation).toHaveBeenCalledWith("subscriptionsResume", {
      subscriptionId: "sub_1",
    });
  });

  it("keeps an app-supplied resume without a subscriptionId", () => {
    const onResume = vi.fn();
    show({ onResume });
    undo()!.click();
    expect(onResume).toHaveBeenCalledOnce();
    expect(convex.mutation).not.toHaveBeenCalled();
  });
});
