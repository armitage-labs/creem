import { useContext, type PropsWithChildren } from "react";
import { SubscriptionContext } from "./subscriptionContext.js";
import { partClass } from "../../core/planCardClasses.js";
import {
  pricingSectionGridClasses,
  pricingSectionTrialGridClasses,
} from "../../core/gridColumns.js";

/**
 * A grid of composed cards, laid out like the default section's grids.
 *
 * The main grid takes the root's `columns`; `"auto"` narrows and widens with
 * the root's plans as the default section does. With `trials`, it is the grid
 * the default section shows trial plans in, one column below the main one. In
 * `unstyled` mode the built-in classes are dropped entirely.
 *
 * @example
 * ```tsx
 * <Subscription.Root plans={["basic", "pro"]}>
 *   <Subscription.Grid>
 *     <Subscription.Item planId="basic">…</Subscription.Item>
 *     <Subscription.Item planId="pro">…</Subscription.Item>
 *   </Subscription.Grid>
 * </Subscription.Root>
 * ```
 */
export const SubscriptionGrid = ({
  className,
  class: classProp,
  trials = false,
  children,
}: PropsWithChildren<{
  className?: string;
  class?: string;
  /** The grid holds trial plans: one column, below the main grid. */
  trials?: boolean;
}>) => {
  const rootContext = useContext(SubscriptionContext);
  const incomingClassName = className ?? classProp ?? "";
  const defaults = trials
    ? pricingSectionTrialGridClasses
    : pricingSectionGridClasses(
        rootContext?.columns ?? "auto",
        rootContext?.sectionLayout ?? {
          count: 3,
          showUnitPicker: false,
          hasEnterprise: false,
        },
      );
  const resolvedClassName = partClass(
    rootContext?.unstyled ?? false,
    defaults,
    incomingClassName,
  );

  return <div className={resolvedClassName}>{children}</div>;
};
