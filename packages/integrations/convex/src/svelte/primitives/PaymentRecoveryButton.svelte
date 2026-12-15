<!--
  @component
  Button that sends the customer to the portal to fix a failed payment.

  Pair it with `PaymentRecoveryBanner` or render it on its own.
-->
<!--
  Renders nothing inside a `Subscription.Root` that names an entity: that root
  is purchase-only, and this widget would act on the default entity's billing.
  It isn't mounted there, so it makes no call at all.
-->
<script lang="ts">
  import { getContext, type ComponentProps } from "svelte";
  import Content from "./PaymentRecoveryButtonContent.svelte";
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
    if (hidden) warnHiddenInPurchaseOnlyRoot("PaymentRecoveryButton");
  });
</script>

{#if !hidden}
  <Content {...props} />
{/if}
