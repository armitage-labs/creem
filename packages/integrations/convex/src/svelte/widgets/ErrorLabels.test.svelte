<!-- Test fixture: one billing widget whose call the test refuses. -->
<script lang="ts">
  import { Product, BillingPortal, BillingHistory, Credits } from "./index.js";
  import PaymentRecoveryButton from "../primitives/PaymentRecoveryButton.svelte";
  import type { BillingLabels } from "../../core/i18n.js";

  let {
    widget,
    labels,
  }: {
    widget: string;
    labels: BillingLabels;
  } = $props();
</script>

{#if widget === "Product.Root"}
  <Product.Root>
    <Product.Item productId="prod_business_m" type="one-time" />
  </Product.Root>
{:else if widget === "BillingPortal"}
  <BillingPortal />
{:else if widget === "PaymentRecoveryButton"}
  <PaymentRecoveryButton {labels} />
{:else if widget === "BillingHistory"}
  <BillingHistory />
{:else if widget === "Credits"}
  <Credits.Root>
    <Credits.Error class="credits-error" />
  </Credits.Root>
{/if}
