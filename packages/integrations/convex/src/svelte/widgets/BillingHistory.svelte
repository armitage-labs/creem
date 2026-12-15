<!--
  @component
  Paginated transaction history backed by Creem's transaction search endpoint.

  Renders transaction rows only; invoice and receipt documents are not included.
  Requires `transactions.search` in the connected API.
-->
<!--
  Renders nothing inside a `Subscription.Root` that names an entity: that root
  is purchase-only, and this widget would act on the default entity's billing.
  It isn't mounted there, so it makes no call at all.
-->
<script lang="ts">
  import { getContext, type ComponentProps } from "svelte";
  import Content from "./BillingHistoryContent.svelte";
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
    if (hidden) warnHiddenInPurchaseOnlyRoot("BillingHistory");
  });
</script>

{#if !hidden}
  <Content {...props} />
{/if}
