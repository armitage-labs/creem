<!--
  @component
  The plan title, from the catalog entry or the synced Creem product.
-->
<script lang="ts">
  import { getSubscriptionItemContext } from "./subscriptionItemContext.js";
  import { partClass, planCardClasses } from "../../core/planCardClasses.js";

  interface Props {
    class?: string;
  }

  let { class: className = undefined }: Props = $props();
  const ctx = getSubscriptionItemContext();
</script>

<h3 class={partClass(ctx.unstyled, planCardClasses.title, className ?? ctx.classes.title)}>
  {ctx.plan.title ?? ctx.plan.planId}
</h3>
