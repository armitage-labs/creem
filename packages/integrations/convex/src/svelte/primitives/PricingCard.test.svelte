<!--
  Test fixture: a plan card with its default parts, the same parts listed as
  an app composes them, or one part with a class of the app's own.
-->
<script lang="ts">
  import type { ComponentProps } from "svelte";
  import PricingCard from "./PricingCard.svelte";
  import { Subscription } from "../widgets/index.js";
  import OwnCta from "./OwnCta.test.svelte";
  import SetUnits from "./SetUnits.test.svelte";
  import SetUnitsAndBuy from "./SetUnitsAndBuy.test.svelte";

  interface Props {
    card: Omit<ComponentProps<typeof PricingCard>, "children">;
    mode: "default" | "composed" | "reordered" | "part" | "own-cta" | "set-units" | "set-units-and-buy" | "null-label";
    part?: string;
    partClass?: string;
  }

  let { card, mode, part = "", partClass = undefined }: Props = $props();

  // The root's `units`, once a test changes them on the mounted card.
  let units = $state<{ value: number | undefined }>();
  export function setUnits(value: number | undefined) {
    units = { value };
  }
  const unitsCard = $derived(units ? { ...card, units: units.value } : card);
</script>

{#if mode === "default"}
  <PricingCard {...card} />
{:else if mode === "composed"}
  <PricingCard {...card}>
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
  </PricingCard>
{:else if mode === "null-label"}
  <!-- A JavaScript app passing a missing label as null. -->
  <PricingCard {...card}>
    <Subscription.ItemCTA checkoutLabel={null as unknown as string} />
  </PricingCard>
{:else if mode === "set-units-and-buy"}
  <PricingCard {...card}>
    <SetUnitsAndBuy />
  </PricingCard>
{:else if mode === "set-units"}
  <PricingCard {...unitsCard}>
    <SetUnits />
    <Subscription.ItemCTA />
  </PricingCard>
{:else if mode === "own-cta"}
  <PricingCard {...card}>
    <OwnCta />
  </PricingCard>
{:else if mode === "reordered"}
  <PricingCard {...card}>
    <Subscription.ItemPrice />
    <p>Billed monthly</p>
    <Subscription.ItemTitle />
    <Subscription.ItemCTA checkoutLabel="Try Pro" />
  </PricingCard>
{:else}
  <PricingCard {...card}>
    {#if part === "frame"}
      <Subscription.ItemTitle />
    {:else if part === "ItemHeader"}
      <Subscription.ItemHeader class={partClass} />
    {:else if part === "ItemTitle"}
      <Subscription.ItemTitle class={partClass} />
    {:else if part === "ItemBadge"}
      <Subscription.ItemBadge class={partClass} />
    {:else if part === "ItemPrice"}
      <Subscription.ItemPrice class={partClass} />
    {:else if part === "ItemPrice amount"}
      <Subscription.ItemPrice mainClass={partClass} />
    {:else if part === "ItemPrice interval"}
      <Subscription.ItemPrice suffixClass={partClass} />
    {:else if part === "ItemPrice tail"}
      <Subscription.ItemPrice tailClass={partClass} />
    {:else if part === "ItemPriceCaption"}
      <Subscription.ItemPriceCaption class={partClass} />
    {:else if part === "ItemActions"}
      <Subscription.ItemActions class={partClass} />
    {:else if part === "ItemUnitPicker"}
      <Subscription.ItemUnitPicker class={partClass} />
    {:else if part === "ItemUnitPicker row"}
      <Subscription.ItemUnitPicker rowClass={partClass} />
    {:else if part === "ItemUnitPicker label"}
      <Subscription.ItemUnitPicker labelClass={partClass} />
    {:else if part === "ItemUnitPicker stepper"}
      <Subscription.ItemUnitPicker numberInputClass={partClass} />
    {:else if part === "ItemUnitPicker change"}
      <Subscription.ItemUnitPicker secondaryClass={partClass} />
    {:else if part === "ItemCTA"}
      <Subscription.ItemCTA class={partClass} />
    {:else if part === "ItemCancel"}
      <Subscription.ItemCancel class={partClass} />
    {:else if part === "ItemTrialCaption"}
      <Subscription.ItemTrialCaption class={partClass} />
    {:else if part === "ItemDescription"}
      <Subscription.ItemDescription class={partClass} />
    {/if}
  </PricingCard>
{/if}
