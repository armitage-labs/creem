<!--
  @component
  Shows and changes the email address Creem sends invoices and receipts to.
  The Creem customer portal does not offer this.

  Renders a `<form>` that owns the state and provides it to the
  `BillingEmail.*` parts. Without children it renders the default layout.

  Renders nothing when the billing entity has no Creem customer record yet
  (customers are created on first checkout), when `canManageBillingEmail` is
  false, or when `customers.billingEmail` and `customers.updateBillingEmail`
  are not both wired.
-->
<!--
  Renders nothing inside a `Subscription.Root` that names an entity: that root
  is purchase-only, and this widget would act on the default entity's billing.
  It isn't mounted there, so it makes no call at all.
-->
<script lang="ts">
  import { getContext, type ComponentProps } from "svelte";
  import Content from "./BillingEmailContent.svelte";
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
    if (hidden) warnHiddenInPurchaseOnlyRoot("BillingEmail.Root");
  });
</script>

{#if !hidden}
  <Content {...props} />
{/if}
