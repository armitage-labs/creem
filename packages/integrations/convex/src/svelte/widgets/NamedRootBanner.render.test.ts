// @vitest-environment jsdom
// Alone in its file: the hidden-widget warning is logged once per module, so
// an earlier test that hid a banner would mask this one.
import { flushSync, mount, unmount } from "svelte";
import { expect, it, vi } from "vitest";
import SubscriptionRoot from "./SubscriptionRoot.svelte";
import {
  CREEM_CONVEX_CONTEXT_KEY,
  type CreemConvexContextValue,
} from "../creemConvexContext.js";
import {
  billingApi,
  billingCatalog,
  billingModel,
} from "../../core/subscriptionRoot.test.fixtures.js";

vi.mock("convex-svelte", () => ({
  useQuery: () => ({
    data: billingModel({ cancelAtPeriodEnd: true, entityId: "org_2" }),
  }),
  useConvexClient: () => ({ action: vi.fn(), mutation: vi.fn() }),
}));

it("warns about no banner the app didn't add to a named root", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const target = document.createElement("div");
  document.body.append(target);
  const provider: CreemConvexContextValue = { api: billingApi };
  const component = mount(SubscriptionRoot, {
    target,
    props: { catalog: billingCatalog, plans: ["team"], entityId: "org_2" },
    context: new Map([[CREEM_CONVEX_CONTEXT_KEY, provider]]),
  });
  flushSync();
  await new Promise((resolve) => setTimeout(resolve, 0));
  flushSync();
  expect(warn).not.toHaveBeenCalled();
  await unmount(component);
});
