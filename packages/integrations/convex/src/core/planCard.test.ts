import { describe, expect, it } from "vitest";
import { defaultBillingLabels } from "./i18n.js";
import {
  resolveCtaLabel,
  resolvePlanCard,
  type PlanCardInput,
} from "./planCard.js";
import {
  cardProducts,
  enterprisePlan,
  freePlan,
  proPlan,
  seatsPlan,
} from "./planCard.test.fixtures.js";

const card = (input: Partial<PlanCardInput> = {}) =>
  resolvePlanCard({
    plan: proPlan,
    selectedCycle: "every-month",
    products: cardProducts,
    showUnitPicker: false,
    reserveTrialCaption: false,
    isGroupSubscribed: false,
    canSwitchPlan: true,
    canActivatePlan: true,
    canContactSales: false,
    labels: defaultBillingLabels,
    ...input,
  });

describe("resolvePlanCard", () => {
  it("offers a recommended plan's trial checkout before a subscription exists", () => {
    const state = card();
    expect(state.badge).toEqual({
      kind: "recommended",
      tone: "filled",
      label: "Recommended",
    });
    expect(state.price).toEqual({ main: "$30", suffix: "/mo", tail: null });
    expect(state.action).toEqual({
      kind: "checkout",
      productId: "prod_pro_m",
      label: "Start free trial",
    });
    expect(state.trialCaption).toBe("14 days free");
  });

  it("marks the subscribed plan current and leaves its action to cancel and units", () => {
    const state = card({
      subscriptionProductId: "prod_pro_m",
      activePlanId: "pro",
      isGroupSubscribed: true,
    });
    expect(state.badge).toEqual({
      kind: "current",
      tone: "faded",
      label: "Current plan",
    });
    expect(state.action).toEqual({ kind: "none" });
    expect(state.trialCaption).toBeNull();
  });

  it("counts down a trial in the current plan's badge", () => {
    const state = card({
      subscriptionProductId: "prod_pro_m",
      subscriptionStatus: "trialing",
      subscriptionTrialEnd: "2026-01-04T00:00:00.000Z",
      now: Date.parse("2026-01-01T00:00:00.000Z"),
    });
    expect(state.badge).toMatchObject({ kind: "trial", tone: "faded" });
    expect(state.badge?.label).toBe("Free trial · 3 days left");
  });

  it("disables the scheduled target with its effective date", () => {
    const state = card({
      isGroupSubscribed: true,
      scheduledUpdate: {
        status: "pending",
        targetProductId: "prod_pro_m",
      } as PlanCardInput["scheduledUpdate"],
      scheduledEffectiveDate: "Dec 28",
    });
    expect(state.badge?.kind).toBe("scheduled");
    expect(state.action).toEqual({
      kind: "scheduled",
      label: defaultBillingLabels.subscription.scheduledPlanWithDate("Dec 28"),
    });
  });

  it("switches a sibling plan and shows the inherited units' total", () => {
    const state = card({
      plan: seatsPlan,
      isGroupSubscribed: true,
      subscriptionProductId: "prod_other",
      subscribedUnits: 3,
      showUnitPicker: true,
    });
    expect(state.action).toMatchObject({
      kind: "switch",
      label: "Switch plan",
    });
    expect(state.price).toEqual({ main: "$30", suffix: "/mo", tail: null });
    expect(state.priceCaption).toBe("$10/mo × 3 units");
    expect(state.showUnitCheckoutControls).toBe(false);
    expect(state.reserveUnitActionHeight).toBe(true);
  });

  it("shows unit checkout controls only with the unit picker", () => {
    expect(card({ plan: seatsPlan }).showUnitCheckoutControls).toBe(false);
    expect(
      card({ plan: seatsPlan, showUnitPicker: true }).showUnitCheckoutControls,
    ).toBe(true);
    expect(
      card({
        plan: seatsPlan,
        showUnitPicker: true,
        subscriptionProductId: "prod_seats_m",
      }).showUnitChange,
    ).toBe(true);
  });

  it("activates an app-owned plan only while plan switches are wired", () => {
    expect(card({ plan: freePlan }).action).toEqual({
      kind: "app-plan",
      appPlanId: "free",
      mode: "activate",
      label: "Get started",
    });
    expect(card({ plan: freePlan, isGroupSubscribed: true }).action).toEqual({
      kind: "app-plan",
      appPlanId: "free",
      mode: "switch",
      label: "Switch plan",
    });
    expect(
      card({ plan: freePlan, canSwitchPlan: false, canActivatePlan: false })
        .action,
    ).toBeNull();
    // Activation and a switch need their own API function.
    expect(card({ plan: freePlan, canActivatePlan: false }).action).toBeNull();
    expect(
      card({ plan: freePlan, isGroupSubscribed: true, canSwitchPlan: false })
        .action,
    ).toBeNull();
    expect(
      card({ plan: freePlan, isGroupSubscribed: true, canActivatePlan: false })
        .action,
    ).toMatchObject({ kind: "app-plan", mode: "switch" });
    expect(card({ plan: freePlan }).price).toEqual({
      main: "Free",
      suffix: null,
      tail: null,
    });
  });

  it("contacts sales through the URL, or a handler, or not at all", () => {
    expect(card({ plan: enterprisePlan }).action).toEqual({
      kind: "contact",
      href: "https://example.com/sales",
      label: "Contact sales",
    });
    const withoutUrl = { ...enterprisePlan, contactUrl: undefined };
    expect(card({ plan: withoutUrl }).action).toBeNull();
    expect(card({ plan: withoutUrl, canContactSales: true }).action).toEqual({
      kind: "contact",
      label: "Contact sales",
    });
  });

  it("names a paid plan without a Creem product unconfigured", () => {
    const state = card({ plan: { ...proPlan, creemProductIds: undefined } });
    expect(state.price).toBeNull();
    expect(state.action).toMatchObject({ kind: "unconfigured" });
  });
});

describe("resolveCtaLabel", () => {
  const checkout = {
    kind: "checkout",
    productId: "prod_pro_m",
    label: "Subscribe",
  } as const;
  const plan = { ...proPlan, title: "Pro" };
  const resolve = (
    input: Partial<Parameters<typeof resolveCtaLabel>[0]> = {},
  ) =>
    resolveCtaLabel({
      action: checkout,
      plan,
      labels: defaultBillingLabels,
      ...input,
    });

  it("names the card's own label with the plan", () => {
    expect(resolve()).toEqual({ label: "Subscribe", name: "Subscribe, Pro" });
  });

  it("leaves an app's label as the whole name", () => {
    expect(resolve({ checkoutLabel: "Try Pro" })).toEqual({
      label: "Try Pro",
      name: undefined,
    });
  });

  it.each([undefined, null])(
    "treats a %s label from the app as none",
    (checkoutLabel) => {
      expect(resolve({ checkoutLabel })).toEqual({
        label: "Subscribe",
        name: "Subscribe, Pro",
      });
      expect(
        resolve({
          action: { kind: "switch", productId: "prod_x", label: "Switch plan" },
          switchLabel: checkoutLabel,
        }),
      ).toEqual({ label: "Switch plan", name: "Switch plan, Pro" });
    },
  );

  it("keeps a translated name that contains the visible label", () => {
    const labels = {
      ...defaultBillingLabels,
      subscription: {
        ...defaultBillingLabels.subscription,
        actionForPlan: (action: string, planTitle: string) =>
          `${planTitle}:  ${action.toUpperCase()}`,
      },
    };
    expect(resolve({ labels }).name).toBe("Pro:  SUBSCRIBE");
  });

  it.each(["Unsubscribe from Pro", "Subscribed: Pro"])(
    "falls back to the default name when the label is only part of a word (%s)",
    (translated) => {
      const labels = {
        ...defaultBillingLabels,
        subscription: {
          ...defaultBillingLabels.subscription,
          actionForPlan: () => translated,
        },
      };
      expect(resolve({ labels }).name).toBe("Subscribe, Pro");
    },
  );

  it("falls back to the default name when a translation drops the visible label", () => {
    const labels = {
      ...defaultBillingLabels,
      subscription: {
        ...defaultBillingLabels.subscription,
        actionForPlan: (_action: string, planTitle: string) =>
          `Jetzt ${planTitle} abonnieren`,
      },
    };
    expect(
      resolve({
        labels,
        action: { ...checkout, label: "Jetzt abonnieren" },
      }).name,
    ).toBe("Jetzt abonnieren, Pro");
  });
});
