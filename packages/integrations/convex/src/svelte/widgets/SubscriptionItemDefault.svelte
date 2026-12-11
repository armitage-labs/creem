<!--
  The default parts of a plan card. A composed card lists the same parts, so
  this is also the reference for composing one.
-->
<script lang="ts">
  import Header from "./SubscriptionItemHeader.svelte";
  import Title from "./SubscriptionItemTitle.svelte";
  import Badge from "./SubscriptionItemBadge.svelte";
  import Price from "./SubscriptionItemPrice.svelte";
  import PriceCaption from "./SubscriptionItemPriceCaption.svelte";
  import Actions from "./SubscriptionItemActions.svelte";
  import UnitPicker from "./SubscriptionUnitPicker.svelte";
  import CTA from "./SubscriptionItemCTA.svelte";
  import Cancel from "./SubscriptionCancel.svelte";
  import TrialCaption from "./SubscriptionItemTrialCaption.svelte";
  import Description from "./SubscriptionItemDescription.svelte";
</script>

<Header>
  <Title />
  <Badge />
</Header>
<Price />
<PriceCaption />
<Actions>
  <UnitPicker />
  <CTA />
  <Cancel />
  <TrialCaption />
</Actions>
<Description />
