<!--
  Test fixture: the default section, the section with each card composed of
  the default parts, or the whole section composed with `Subscription.Grid`.
-->
<script lang="ts">
  import { Subscription } from "./index.js";

  let {
    rootProps,
    mode,
  }: {
    rootProps: Record<string, unknown>;
    mode: "default" | "item" | "grid" | "grid-composed" | "single-item";
  } = $props();
</script>

{#snippet parts()}
  <Subscription.ItemHeader>
    <Subscription.ItemTitle />
    <Subscription.ItemBadge />
  </Subscription.ItemHeader>
  <Subscription.ItemPrice />
  <Subscription.ItemPriceCaption />
  <Subscription.ItemActions>
    <Subscription.ItemUnitPicker />
    <Subscription.ItemCTA />
    <Subscription.ItemCancel />
    <Subscription.ItemTrialCaption />
  </Subscription.ItemActions>
  <Subscription.ItemDescription />
{/snippet}

{#if mode === "single-item"}
  <Subscription.Root {...rootProps}>
    <Subscription.Item planId="business" />
  </Subscription.Root>
{:else if mode === "default"}
  <Subscription.Root {...rootProps} />
{:else if mode === "item"}
  <Subscription.Root {...rootProps}>
    {#snippet item(_plan: unknown)}
      {@render parts()}
    {/snippet}
  </Subscription.Root>
{:else if mode === "grid-composed"}
  <Subscription.Root {...rootProps}>
    <Subscription.Grid>
      <Subscription.Item planId="pro">{@render parts()}</Subscription.Item>
      <Subscription.Item planId="business">{@render parts()}</Subscription.Item>
      <Subscription.Item planId="enterprise">{@render parts()}</Subscription.Item>
    </Subscription.Grid>
    <Subscription.Grid trials>
      <Subscription.Item planId="trial">{@render parts()}</Subscription.Item>
    </Subscription.Grid>
  </Subscription.Root>
{:else}
  <Subscription.Root {...rootProps}>
    <Subscription.Grid>
      <Subscription.Item planId="pro" />
      <Subscription.Item planId="business" />
      <Subscription.Item planId="enterprise" />
    </Subscription.Grid>
    <Subscription.Grid trials>
      <Subscription.Item planId="trial" />
    </Subscription.Grid>
  </Subscription.Root>
{/if}
