<!--
  @component
  The plan description, rendered from Markdown.
-->
<script lang="ts">
  import { getSubscriptionItemContext } from "./subscriptionItemContext.js";
  import { partClass, planCardClasses } from "../../core/planCardClasses.js";
  import { renderMarkdown } from "../../core/markdown.js";

  interface Props {
    class?: string;
  }

  let { class: className = undefined }: Props = $props();
  const ctx = getSubscriptionItemContext();
  const html = $derived(renderMarkdown(ctx.plan.description));
</script>

{#if html}
  <div class={partClass(ctx.unstyled, planCardClasses.description, className ?? ctx.classes.description)}>
    <!-- eslint-disable-next-line svelte/no-at-html-tags — merchant-authored markdown from Creem, sanitized by renderMarkdown -->
    {@html html}
  </div>
{/if}
