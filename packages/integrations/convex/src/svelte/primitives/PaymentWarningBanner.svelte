<!--
  @component
  Warning banner for a pending, refunded, or partially refunded payment.
-->
<script lang="ts">
  /* global $props, $derived */
  import type { PaymentSnapshot } from "../../core/types.js";
  import {
    defaultBillingLabels,
    type BillingLabels,
  } from "../../core/i18n.js";
  import {
    partClass,
    paymentBannerClasses,
  } from "../../core/planCardClasses.js";

  interface Props {
    payment?: PaymentSnapshot | null;
    /** Wins over the default classes: they sit in the `creem-base:` layer. */
    className?: string;
    /** Drop the default classes, keeping only `className`. */
    unstyled?: boolean;
    labels?: BillingLabels;
  }

  let {
    payment = null,
    className = "",
    unstyled = false,
    labels = defaultBillingLabels,
  }: Props = $props();

  const activePayment = $derived(payment ?? null);
  const show = $derived(activePayment != null && activePayment.status !== "paid");
  const message = $derived(
    activePayment?.status === "pending"
      ? labels.paymentWarning.pending
      : activePayment?.status === "partially_refunded"
        ? labels.paymentWarning.partiallyRefunded
        : labels.paymentWarning.refunded,
  );
</script>

{#if show}
  <div
    class={partClass(
      unstyled,
      `${paymentBannerClasses.root} ${paymentBannerClasses.warning}`,
      className,
    )}
  >
    {message}
  </div>
{/if}
