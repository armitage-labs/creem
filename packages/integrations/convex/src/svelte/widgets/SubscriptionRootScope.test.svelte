<!-- Test fixture: a Subscription.Root whose props a test can change. -->
<script lang="ts">
  import { untrack } from "svelte";
  import SubscriptionRoot from "./SubscriptionRoot.svelte";

  let {
    rootProps,
    expose,
  }: {
    rootProps: Record<string, unknown>;
    expose: (setProps: (next: Record<string, unknown>) => void) => void;
  } = $props();

  let props = $state.raw(untrack(() => rootProps));
  untrack(() => expose((next) => (props = { ...props, ...next })));
</script>

<SubscriptionRoot {...props} />
