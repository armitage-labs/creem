<!-- Test fixture: a standalone Product.Root with a checkout guard (by default one that throws). -->
<script lang="ts">
  import type { CheckoutIntent } from "../../core/types.js";
  import ProductRoot from "./ProductRoot.svelte";
  import ProductItem from "./Product.svelte";

  let {
    onBeforeCheckout = () => {
      throw new Error("guard broke");
    },
  }: {
    onBeforeCheckout?: (intent: CheckoutIntent) => Promise<boolean> | boolean;
  } = $props();
</script>

<ProductRoot {onBeforeCheckout}>
  <ProductItem productId="prod_business_m" type="one-time" />
</ProductRoot>
