<!--
  @component
  The cancel button of the card the customer has. Opens the root's
  confirmation dialog, and renders nothing on other cards, while cancellation
  is unavailable, or while the change-units flow is open.
-->
<script lang="ts">
  import { getSubscriptionItemContext } from "./subscriptionItemContext.js";
  import { partClass, planCardClasses } from "../../core/planCardClasses.js";

  interface Props {
    class?: string;
    /** Cancel button label override. */
    label?: string;
  }

  let { class: className = undefined, label = undefined }: Props = $props();
  const ctx = getSubscriptionItemContext();
</script>

{#if ctx.onCancelSubscription && !ctx.editingUnits}
  <button
    type="button"
    class={partClass(ctx.unstyled, planCardClasses.cancel, className ?? ctx.classes.cancel)}
    onclick={ctx.onCancelSubscription}
  >
    {label ?? ctx.labels.subscription.cancelSubscription}
  </button>
{/if}
