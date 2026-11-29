<!-- Test fixture: a Product.Root whose checkout guard throws. -->
<script lang="ts">
  import ProductRoot from "./ProductRoot.svelte";
  import ProductItem from "./Product.svelte";
</script>

<ProductRoot
  onBeforeCheckout={() => {
    throw new Error("guard broke");
  }}
>
  <ProductItem productId="prod_business_m" type="one-time" />
</ProductRoot>
