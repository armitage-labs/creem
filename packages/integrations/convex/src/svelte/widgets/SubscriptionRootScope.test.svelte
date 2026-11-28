<!-- Test fixture: a Subscription.Root whose entityId a test can change. -->
<script lang="ts">
  import { untrack } from "svelte";
  import SubscriptionRoot from "./SubscriptionRoot.svelte";

  let {
    rootProps,
    entityId: initialEntityId = undefined,
    expose,
  }: {
    rootProps: Record<string, unknown>;
    entityId?: string;
    expose: (setEntityId: (next: string | undefined) => void) => void;
  } = $props();

  let entityId = $state(untrack(() => initialEntityId));
  untrack(() => expose((next) => (entityId = next)));
</script>

<SubscriptionRoot {...rootProps} {entityId} />
