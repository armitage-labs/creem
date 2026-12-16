<!--
  @component
  A grid of composed cards, laid out like the default section's grids.

  The main grid takes the root's `columns`; `"auto"` narrows and widens with
  the root's plans as the default section does. With `trials`, it is the grid
  the default section shows trial plans in, one column below the main one.
-->
<script lang="ts">
  import { getContext } from "svelte";
  import {
    SUBSCRIPTION_CONTEXT_KEY,
    type SubscriptionContextValue,
  } from "./subscriptionContext.js";
  import { partClass } from "../../core/planCardClasses.js";
  import {
    pricingSectionGridClasses,
    pricingSectionTrialGridClasses,
  } from "../../core/gridColumns.js";

  interface Props {
    class?: string;
    /** The grid holds trial plans: one column, below the main grid. */
    trials?: boolean;
    children?: import("svelte").Snippet;
  }

  let { class: className = "", trials = false, children }: Props = $props();
  const rootContext = getContext<SubscriptionContextValue | undefined>(
    SUBSCRIPTION_CONTEXT_KEY,
  );
  const defaults = $derived(
    trials
      ? pricingSectionTrialGridClasses
      : pricingSectionGridClasses(
          rootContext?.getColumns() ?? "auto",
          rootContext?.getSectionLayout() ?? {
            count: 3,
            showUnitPicker: false,
            hasEnterprise: false,
          },
        ),
  );
  const resolvedClass = $derived(
    partClass(rootContext?.getUnstyled() ?? false, defaults, className),
  );
</script>

<div class={resolvedClass}>
  {#if children}
    {@render children()}
  {/if}
</div>
