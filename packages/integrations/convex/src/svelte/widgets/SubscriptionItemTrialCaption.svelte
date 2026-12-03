<!--
  @component
  The trial offer under the call to action, such as "14 days free".

  On a card without a trial it keeps an empty row while a sibling card has one,
  so the cards of a grid stay aligned.
-->
<script lang="ts">
  import { getSubscriptionItemContext } from "./subscriptionItemContext.js";
  import { partClass, planCardClasses } from "../../core/planCardClasses.js";

  interface Props {
    class?: string;
  }

  let { class: className = undefined }: Props = $props();
  const ctx = getSubscriptionItemContext();
  const resolvedClass = $derived(
    partClass(ctx.unstyled, planCardClasses.trialCaption, className ?? ctx.classes.trialCaption),
  );
</script>

<!-- `data-part` lets `ItemActions` reserve this row only where it is placed. -->
{#if ctx.card.trialCaption}
  <p data-part="trial-caption" class={resolvedClass}>{ctx.card.trialCaption}</p>
{:else if ctx.card.reserveTrialCaption}
  <!-- Non-breaking space keeps the row height identical to a captioned card. -->
  <p data-part="trial-caption" aria-hidden="true" class={resolvedClass}>&nbsp;</p>
{/if}
