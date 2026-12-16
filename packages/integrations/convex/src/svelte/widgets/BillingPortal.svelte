<!--
  @component
  Button that opens the Creem customer billing portal.

  Renders nothing when the billing entity has no Creem customer record yet
  (customers are created on first checkout) or when `canAccessPortal` is false.
-->
<!--
  Renders nothing inside a `Subscription.Root` that names an entity: that root
  is purchase-only, and this widget would act on the default entity's billing.
  It isn't mounted there, so it makes no call at all.
-->
<script lang="ts">
  import { getContext, type ComponentProps } from "svelte";
  import Content from "./BillingPortalContent.svelte";
  import {
    BILLING_GATE_CONTEXT_KEY,
    warnHiddenInPurchaseOnlyRoot,
    type BillingGateContextValue,
  } from "../billingGateContext.js";

  let props: ComponentProps<typeof Content> = $props();

  const root = getContext<BillingGateContextValue | undefined>(
    BILLING_GATE_CONTEXT_KEY,
  );
  const hidden = $derived(root?.purchaseOnly() ?? false);

  $effect(() => {
    if (hidden) warnHiddenInPurchaseOnlyRoot("BillingPortal");
  });
</script>

{#if !hidden}
  <Content {...props} />
{/if}
