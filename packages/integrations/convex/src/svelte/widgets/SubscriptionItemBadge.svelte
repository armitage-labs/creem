<!--
  @component
  The card's badge: the current plan (with the days left of a trial), a
  scheduled plan, or a recommended one. Renders nothing for other plans.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getSubscriptionItemContext } from "./subscriptionItemContext.js";
  import { partClass, planCardClasses } from "../../core/planCardClasses.js";

  interface Props {
    /** Badge text, replacing the label of the card's state. Shows on every card. */
    label?: string;
    class?: string;
    /** Badge content of your own. Shows on every card; read the state from the item context. */
    children?: Snippet;
  }

  let { label = undefined, class: className = undefined, children }: Props = $props();

  const ctx = getSubscriptionItemContext();
  const badge = $derived(ctx.card.badge);
  const text = $derived(label ?? badge?.label ?? null);
  const resolvedClass = $derived(
    partClass(
      ctx.unstyled,
      badge?.tone === "faded"
        ? planCardClasses.badge.faded
        : planCardClasses.badge.filled,
      className ?? ctx.classes.badge,
    ),
  );
</script>

{#if children || text != null}
  <span class={resolvedClass}>
    {#if children}
      {@render children()}
    {:else}
      {text}
    {/if}
  </span>
{/if}
