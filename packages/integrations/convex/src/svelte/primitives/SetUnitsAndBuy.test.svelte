<!-- Test fixture: sets a quantity and checks out in one click. -->
<script lang="ts">
  import { getSubscriptionItemContext } from "../widgets/subscriptionItemContext.js";

  const ctx = getSubscriptionItemContext();
</script>

<button
  type="button"
  onclick={() => {
    ctx.setCheckoutUnits(5);
    void ctx.runAction?.();
  }}
>
  Buy five seats
</button>
