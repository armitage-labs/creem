import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const readSource = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

const librarySource = readSource("../../library.css");
const svelteRootSource = readSource("./SubscriptionRootContent.svelte");
const svelteGridSource = readSource("./SubscriptionGrid.svelte");
const svelteSelectorSource = [
  readSource("./SubscriptionGroupSelector.svelte"),
  readSource("./SubscriptionIntervalSelector.svelte"),
  readSource("../primitives/SegmentGroup.svelte"),
].join("\n");

const reactRootSource = readSource("../../react/widgets/SubscriptionRoot.tsx");
const reactGridSource = readSource("../../react/widgets/SubscriptionGrid.tsx");
const reactSelectorSource = [
  readSource("../../react/widgets/SubscriptionGroupSelector.tsx"),
  readSource("../../react/widgets/SubscriptionIntervalSelector.tsx"),
  readSource("../../react/primitives/SegmentGroup.tsx"),
].join("\n");

describe("Subscription unstyled mode", () => {
  it("defines the creem-base: defaults in the base layer", () => {
    // `scripts/creem-base.test.mjs` checks the compiled layer order.
    expect(librarySource).toContain('@import "./creem-base.css";');
    expect(librarySource).not.toContain("@custom-variant creem-base");
  });

  it("exposes unstyled from Subscription.Root through Svelte and React context", () => {
    expect(svelteRootSource).toContain("unstyled?: boolean");
    expect(svelteRootSource).toContain("getUnstyled: () => unstyled");

    expect(reactRootSource).toContain("unstyled?: boolean");
    expect(reactRootSource).toContain("unstyled,");
  });

  it("removes built-in layout and selector classes when unstyled is enabled", () => {
    expect(svelteGridSource).toContain("rootContext?.getUnstyled()");
    expect(svelteSelectorSource).toContain(
      "unstyled ? className : `creem-base:flex creem-base:justify-center ${className}`",
    );
    expect(svelteSelectorSource).toContain(
      "unstyled ? className : `creem-base:segment-group ${className}`",
    );

    expect(reactGridSource).toContain("rootContext?.unstyled");
    expect(reactSelectorSource).toContain(
      "`creem-base:flex creem-base:justify-center ${className}`",
    );
    expect(reactSelectorSource).toContain(
      "`creem-base:segment-group ${className}`",
    );
  });
  // The card and its parts are covered by behaviour: see
  // `core/planCardClasses.test.ts` and the `PricingCard` render tests.
});

describe("Subscription catalog plan mapping", () => {
  it("derives plans from the shared core module in both frameworks", () => {
    // Plan resolution used to be duplicated in both roots and was asserted
    // here by source text. It now lives in `core/subscriptionModel.ts` and is
    // covered behaviourally by `core/subscriptionModel.test.ts`; this only
    // guards against a root re-inlining its own copy.
    for (const source of [svelteRootSource, reactRootSource]) {
      expect(source).toContain('from "../../core/subscriptionModel.js"');
      expect(source).toContain("resolveUIPlans");
      expect(source).toContain("filterVisiblePlans");
      expect(source).not.toContain("eligibility: catalogEntry?.eligibility");
    }
  });
});
