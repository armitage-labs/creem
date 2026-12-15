import type { AppPlanUpdateBehavior, UpdateBehavior } from "./types.js";
import type {
  SubscriptionUpdateArgs,
  SubscriptionUpdateWireArgs,
} from "./validators.js";

/**
 * The shape checks of `parseSubscriptionUpdateArgs`, without its client policy.
 * Not part of the public API: a caller must apply a policy of its own.
 */
export const narrowSubscriptionUpdateArgs = (
  args: SubscriptionUpdateWireArgs,
): SubscriptionUpdateArgs => {
  const target = parseSubscriptionUpdateTarget(args);
  return args.expectedEntityId === undefined
    ? target
    : { ...target, expectedEntityId: args.expectedEntityId };
};

const parseSubscriptionUpdateTarget = (
  args: SubscriptionUpdateWireArgs,
): SubscriptionUpdateArgs => {
  const paidBehaviors = new Set([
    "proration-charge-immediately",
    "proration-charge",
    "proration-none",
    "period-end",
  ]);

  switch (args.kind) {
    case "plan": {
      if (!args.productId) {
        throw new Error('kind: "plan" requires productId');
      }
      if (args.appPlanId) {
        throw new Error('kind: "plan" cannot also set appPlanId');
      }
      if (args.units !== undefined) {
        throw new Error(
          'kind: "plan" cannot also set units — send a separate kind: "units" update',
        );
      }
      if (args.updateBehavior && !paidBehaviors.has(args.updateBehavior)) {
        throw new Error(
          `updateBehavior: "${args.updateBehavior}" is not valid for a paid plan switch`,
        );
      }
      return {
        kind: "plan",
        productId: args.productId,
        ...(args.subscriptionId ? { subscriptionId: args.subscriptionId } : {}),
        ...(args.updateBehavior
          ? {
              updateBehavior: args.updateBehavior as UpdateBehavior,
            }
          : {}),
      };
    }
    case "units": {
      if (args.units === undefined) {
        throw new Error('kind: "units" requires units');
      }
      if (args.productId || args.appPlanId) {
        throw new Error('kind: "units" cannot also set productId or appPlanId');
      }
      if (args.updateBehavior && !paidBehaviors.has(args.updateBehavior)) {
        throw new Error(
          `updateBehavior: "${args.updateBehavior}" is not valid for a unit update`,
        );
      }
      return {
        kind: "units",
        units: args.units,
        ...(args.subscriptionId ? { subscriptionId: args.subscriptionId } : {}),
        ...(args.updateBehavior
          ? {
              updateBehavior: args.updateBehavior as UpdateBehavior,
            }
          : {}),
      };
    }
    case "app-plan": {
      if (!args.appPlanId) {
        throw new Error('kind: "app-plan" requires appPlanId');
      }
      if (args.productId || args.units !== undefined) {
        throw new Error('kind: "app-plan" cannot also set productId or units');
      }
      if (
        args.updateBehavior &&
        args.updateBehavior !== "period-end" &&
        args.updateBehavior !== "immediate"
      ) {
        throw new Error(
          `updateBehavior: "${args.updateBehavior}" is not valid for an app-plan switch`,
        );
      }
      return {
        kind: "app-plan",
        appPlanId: args.appPlanId,
        ...(args.subscriptionId ? { subscriptionId: args.subscriptionId } : {}),
        ...(args.updateBehavior
          ? {
              updateBehavior: args.updateBehavior as AppPlanUpdateBehavior,
            }
          : {}),
      };
    }
  }
};
