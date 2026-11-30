<!--
  @component
  The unit price breakdown under the price of a unit-based plan the customer
  has, such as `$10/mo × 3 units`.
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

{#if ctx.card.priceCaption}
  <p class={partClass(ctx.unstyled, planCardClasses.priceCaption, className ?? ctx.classes.priceCaption)}>
    {ctx.card.priceCaption}
  </p>
{/if}
