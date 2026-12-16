<!--
  Inside a root that names an entity, a `Subscription.Root` without one would
  load and act on the default entity: like the other billing widgets, it
  renders nothing there. A root that names an entity is its own scope.
-->
<script lang="ts">
  import { getContext, type ComponentProps } from "svelte";
  import Content from "./SubscriptionRootContent.svelte";
  import {
    BILLING_GATE_CONTEXT_KEY,
    warnHiddenInPurchaseOnlyRoot,
    type BillingGateContextValue,
  } from "../billingGateContext.js";

  let props: ComponentProps<typeof Content> = $props();

  const outer = getContext<BillingGateContextValue | undefined>(
    BILLING_GATE_CONTEXT_KEY,
  );
  const hidden = $derived(
    (outer?.purchaseOnly() ?? false) && props.entityId === undefined,
  );

  $effect(() => {
    if (hidden) warnHiddenInPurchaseOnlyRoot("Subscription.Root");
  });
</script>

{#if !hidden}
  <Content {...props} />
{/if}
