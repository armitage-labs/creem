<!-- Test fixture: a Product.Root and a Subscription.Root for a named entity. -->
<script lang="ts">
  import ProductRoot from "./ProductRoot.svelte";
  import ProductItem from "./Product.svelte";
  import SubscriptionRoot from "./SubscriptionRoot.svelte";

  let { catalog }: { catalog: unknown } = $props();
</script>

<ProductRoot>
  <ProductItem productId="prod_business_m" type="recurring" />
</ProductRoot>
<SubscriptionRoot
  catalog={catalog as never}
  plans={["team", "business"]}
  entityId="org_2"
/>
