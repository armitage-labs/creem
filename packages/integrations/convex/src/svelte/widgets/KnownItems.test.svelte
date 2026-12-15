<!-- Test fixture: compositions around a Subscription.Root that names an entity. -->
<script lang="ts">
  import SubscriptionRoot from "./SubscriptionRoot.svelte";
  import Credits from "./Credits.svelte";
  import CreditsAmount from "./CreditsAmount.svelte";
  import CreditsRefresh from "./CreditsRefresh.svelte";

  let {
    catalog,
    mode,
  }: { catalog: unknown; mode: "nestedDefaultRoot" | "creditsAcrossNamed" } =
    $props();
</script>

{#if mode === "nestedDefaultRoot"}
  <SubscriptionRoot catalog={catalog as never} plans={["team"]} entityId="org_2">
    <SubscriptionRoot catalog={catalog as never} plans={["business"]} />
  </SubscriptionRoot>
{:else}
  <Credits>
    <CreditsAmount />
    <SubscriptionRoot
      catalog={catalog as never}
      plans={["team"]}
      entityId="org_2"
    >
      <CreditsRefresh />
    </SubscriptionRoot>
  </Credits>
{/if}
