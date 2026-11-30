<!--
  @component
  The column under the price holding the unit picker, the call to action, the
  cancel button and the trial caption.

  Its minimum height keeps these rows as tall on every card of a grid, so the
  descriptions below line up.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getSubscriptionItemContext } from "./subscriptionItemContext.js";
  import { partClass, planCardActionsClass } from "../../core/planCardClasses.js";

  interface Props {
    class?: string;
    children?: Snippet;
  }

  let { class: className = undefined, children }: Props = $props();
  const ctx = getSubscriptionItemContext();
</script>

<div class={partClass(ctx.unstyled, planCardActionsClass(ctx.card), className ?? ctx.classes.actions)}>
  {@render children?.()}
</div>
