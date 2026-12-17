<script lang="ts">
  import { getCreditsContext } from "./creditsContext.js";

  interface Props {
    /** Error container CSS class. It replaces the defaults. */
    class?: string;
  }

  let {
    class: className = "creem-base:body-m creem-base:radius-m creem-base:border creem-base:border-error-border-subtle creem-base:bg-error-surface-subtle creem-base:px-3 creem-base:py-2 creem-base:text-error-foreground-default",
  }: Props = $props();

  const credits = getCreditsContext();
</script>

{#if credits.error}
  <div role="alert" class={className}>{credits.error}</div>
{/if}
