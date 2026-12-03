<!--
  @component
  The plan price for the selected cycle, split into its amount, its interval
  and any text after it, so each can be styled on its own.
-->
<script lang="ts">
  import { getSubscriptionItemContext } from "./subscriptionItemContext.js";
  import { partClass, planCardClasses } from "../../core/planCardClasses.js";

  interface Props {
    /** Class of the row holding the price. */
    class?: string;
    /** Class of the amount, such as `$30`, or of a label such as "Free". */
    mainClass?: string;
    /** Class of the interval, such as `/mo`. */
    suffixClass?: string;
    /** Class of the text after the interval. */
    tailClass?: string;
  }

  let {
    class: className = undefined,
    mainClass = undefined,
    suffixClass = undefined,
    tailClass = undefined,
  }: Props = $props();
  const ctx = getSubscriptionItemContext();
  const price = $derived(ctx.card.price);
</script>

<!-- The spans touch, so an unstyled price reads "$30/mo" as in React. -->
{#if price}
  <div class={partClass(ctx.unstyled, planCardClasses.price, className ?? ctx.classes.price?.root)}
    ><span class={partClass(ctx.unstyled, planCardClasses.priceMain, mainClass ?? ctx.classes.price?.main)}
      >{price.main}</span
    >{#if price.suffix}<span
        class={partClass(ctx.unstyled, planCardClasses.priceSuffix, suffixClass ?? ctx.classes.price?.suffix)}
        >{price.suffix}</span
      >{/if}{#if price.tail}<span
        class={partClass(ctx.unstyled, planCardClasses.priceTail, tailClass ?? ctx.classes.price?.tail)}
        >{price.tail}</span
      >{/if}</div
  >
{/if}
