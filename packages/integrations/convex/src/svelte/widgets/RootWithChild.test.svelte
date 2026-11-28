<!-- Test fixture: a Subscription.Root with a composed child, whose props a test can change. -->
<script lang="ts">
  import { untrack } from "svelte";
  import SubscriptionRoot from "./SubscriptionRoot.svelte";
  import ProductRoot from "./ProductRoot.svelte";
  import ProductItem from "./Product.svelte";
  import ScheduledChangeBanner from "../primitives/ScheduledChangeBanner.svelte";

  let {
    rootProps,
    child,
    onBeforeCheckout = undefined,
    expose,
  }: {
    rootProps: Record<string, unknown>;
    child: "banner" | "product";
    onBeforeCheckout?: () => Promise<boolean>;
    expose: (setProps: (next: Record<string, unknown>) => void) => void;
  } = $props();

  let props = $state.raw(untrack(() => rootProps));
  untrack(() => expose((next) => (props = { ...props, ...next })));
</script>

<SubscriptionRoot {...props}>
  {#if child === "banner"}
    <ScheduledChangeBanner
      cancelAtPeriodEnd
      currentPeriodEnd="2026-12-28T00:00:00.000Z"
    />
  {:else}
    <ProductRoot {onBeforeCheckout}>
      <ProductItem productId="prod_business_m" type="one-time" />
    </ProductRoot>
  {/if}
</SubscriptionRoot>
