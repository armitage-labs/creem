<!--
  @component
  The card's top row, holding the title and the badge.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getSubscriptionItemContext } from "./subscriptionItemContext.js";
  import { partClass, planCardClasses } from "../../core/planCardClasses.js";

  interface Props {
    class?: string;
    children?: Snippet;
  }

  let { class: className = undefined, children }: Props = $props();
  const ctx = getSubscriptionItemContext();
</script>

<div class={partClass(ctx.unstyled, planCardClasses.header, className ?? ctx.classes.header)}>
  {@render children?.()}
</div>
