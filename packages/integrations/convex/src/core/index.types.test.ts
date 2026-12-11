// Type assertions: `pnpm check` (tsc over src) fails when an export is missing.
import type { ComponentProps } from "react";
import { describe, expectTypeOf, it } from "vitest";
import type * as core from "./index.js";
import type * as react from "../react/index.js";
import type { PlanCardPartClasses } from "./planCardClasses.js";

describe("plan card types", () => {
  it("come from /core as from the framework entry points", () => {
    expectTypeOf<core.PlanCardPartClasses>().toEqualTypeOf<PlanCardPartClasses>();
    expectTypeOf<react.PlanCardPartClasses>().toEqualTypeOf<core.PlanCardPartClasses>();
    expectTypeOf<react.PlanCardState>().toEqualTypeOf<core.PlanCardState>();
  });

  it("checks every part and inner element key", () => {
    expectTypeOf<{
      price: { suffix: string };
      badge: string;
    }>().toExtend<core.PlanCardPartClasses>();
    expectTypeOf<{
      price: { amount: string };
    }>().not.toExtend<core.PlanCardPartClasses>();
    expectTypeOf<{ badges: string }>().not.toExtend<core.PlanCardPartClasses>();
  });
});

describe("call to action labels", () => {
  it("accept null as no label, as at runtime", () => {
    type Props = ComponentProps<typeof react.Subscription.ItemCTA>;
    expectTypeOf<null>().toExtend<Props["checkoutLabel"]>();
    expectTypeOf<null>().toExtend<Props["switchLabel"]>();
    expectTypeOf<string | null | undefined>().toExtend<
      Props["checkoutLabel"]
    >();
  });
});
