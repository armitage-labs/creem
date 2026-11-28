// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlanChoice, type PlanChoiceProps } from "./PlanChoice.js";
import type { UIPlanEntry } from "../../core/types.js";
import { defaultBillingLabels, type BillingLabels } from "../../core/i18n.js";

// jsdom has no `CSS.escape`, which Ark's radio group uses to find its inputs.
globalThis.CSS ??= { escape: (value: string) => value } as typeof CSS;

const plan = (planId: string, extra: Partial<UIPlanEntry> = {}): UIPlanEntry =>
  ({
    planId,
    title: planId[0].toUpperCase() + planId.slice(1),
    category: "paid",
    billingCycles: ["every-month"],
    creemProductIds: { "every-month": `${planId}_monthly` },
    ...extra,
  }) as UIPlanEntry;

// A complete label object written before the plan choice existed: its two
// labels are optional, so this type-checks, and the defaults fill them in.
const labelsWithoutPlanChoice = (): BillingLabels => {
  const subscription: BillingLabels["subscription"] = {
    ...defaultBillingLabels.subscription,
  };
  delete subscription.continueToCheckout;
  delete subscription.choosePlan;
  return { ...defaultBillingLabels, subscription };
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const show = async (props: PlanChoiceProps) => {
  await act(async () => root.render(<PlanChoice {...props} />));
};

describe("<PlanChoice> (React)", () => {
  it("offers the plans as one choice, the recommended one first chosen, and checks out the one chosen", async () => {
    const onCheckout = vi.fn();
    await show({
      plans: [
        plan("basic"),
        plan("pro", { recommended: true }),
        plan("trial", { category: "trial" }),
      ],
      selectedCycle: "every-month",
      onCheckout,
    });
    const radios = [
      ...container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    ];
    expect(radios.map((radio) => radio.value)).toEqual(["basic", "pro"]);
    expect(radios.find((radio) => radio.checked)?.value).toBe("pro");

    await act(async () => radios[0].click());
    const button = container.querySelector<HTMLButtonElement>(
      '[data-part="checkout"]',
    )!;
    expect(button.textContent).toBe("Continue to checkout");
    await act(async () => button.click());
    expect(onCheckout).toHaveBeenCalledWith({
      plan: expect.objectContaining({ planId: "basic" }),
      productId: "basic_monthly",
    });
  });

  it("shows the subscribed plan as current and never chooses it", async () => {
    await show({
      plans: [plan("basic"), plan("pro")],
      selectedCycle: "every-month",
      subscribedProductIds: ["basic_monthly"],
      onCheckout: vi.fn(),
    });
    expect(
      container.querySelector<HTMLInputElement>('input[value="basic"]')!
        .disabled,
    ).toBe(true);
    expect(
      container.querySelector<HTMLInputElement>('input[value="pro"]')!.checked,
    ).toBe(true);
    expect(container.textContent).toContain("Current plan");
  });

  it.each([
    [
      "throws",
      () => {
        throw new Error("broke");
      },
    ],
    ["rejects", () => Promise.reject(new Error("broke"))],
  ])("unlocks the button when onCheckout %s", async (_, onCheckout) => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    await show({
      plans: [plan("basic")],
      selectedCycle: "every-month",
      onCheckout,
    });
    const button = container.querySelector<HTMLButtonElement>(
      '[data-part="checkout"]',
    )!;
    await act(async () => button.click());
    expect(consoleError).toHaveBeenCalledWith(
      "[creem] plan choice checkout failed",
      expect.any(Error),
    );
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe("Continue to checkout");
    consoleError.mockRestore();
  });

  it("falls back to the default labels missing from a full label object", async () => {
    await show({
      plans: [plan("basic")],
      selectedCycle: "every-month",
      onCheckout: vi.fn(),
      labels: labelsWithoutPlanChoice(),
    });
    expect(
      container
        .querySelector('[role="radiogroup"]')
        ?.getAttribute("aria-label"),
    ).toBe("Choose a plan");
    expect(container.querySelector('[data-part="checkout"]')?.textContent).toBe(
      "Continue to checkout",
    );
  });
});
