<!-- Test fixture: a call to action of the app's own, running the card's action. -->
<script lang="ts">
  import { getSubscriptionItemContext } from "../widgets/subscriptionItemContext.js";

  const ctx = getSubscriptionItemContext();
</script>

<button
  type="button"
  onclick={() => {
    void ctx.runAction?.();
    void ctx.onCheckout?.();
  }}
>
  Own CTA
</button>
