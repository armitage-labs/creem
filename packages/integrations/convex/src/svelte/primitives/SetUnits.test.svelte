<!-- Test fixture: a quantity control of the app's own. -->
<script lang="ts">
  import { getSubscriptionItemContext } from "../widgets/subscriptionItemContext.js";

  const ctx = getSubscriptionItemContext();
</script>

<button type="button" onclick={() => ctx.setCheckoutUnits(5)}>Five seats</button>
