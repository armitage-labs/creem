// @vitest-environment jsdom
// Alone in its file: the hidden-widget warning is logged once per module, so
// an earlier test that hid a banner would mask this one.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CreemConvexProvider } from "../CreemConvexProvider.js";
import { Subscription } from "./index.js";
import {
  billingApi,
  billingCatalog,
  billingModel,
} from "../../core/subscriptionRoot.test.fixtures.js";

vi.mock("convex/react", () => ({
  useQuery: () => billingModel({ cancelAtPeriodEnd: true, entityId: "org_2" }),
  useConvex: () => ({ action: vi.fn(), mutation: vi.fn() }),
}));

it("warns about no banner the app didn't add to a named root", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <CreemConvexProvider api={billingApi}>
        <Subscription.Root
          catalog={billingCatalog}
          plans={["team"]}
          entityId="org_2"
        />
      </CreemConvexProvider>,
    );
  });
  expect(warn).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
