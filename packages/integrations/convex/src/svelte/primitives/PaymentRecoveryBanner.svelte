<!--
  @component
  Banner shown while a subscription is in a recoverable failed-payment state,
  prompting the customer to update their payment method.
-->
<script lang="ts">
  import type {
    BillingSnapshotSubscription,
    BillingSnapshot,
    PaymentRecoveryState,
    SubscriptionSnapshot,
  } from "../../core/types.js";
  import { derivePaymentRecoveryState } from "../../core/selectors.js";
  import {
    partClass,
    paymentBannerClasses,
  } from "../../core/planCardClasses.js";
  import {
    defaultBillingLabels,
    type BillingLabels,
  } from "../../core/i18n.js";

  interface Props {
    snapshot?: BillingSnapshot | null;
    subscriptions?:
      | SubscriptionSnapshot
      | SubscriptionSnapshot[]
      | BillingSnapshotSubscription
      | BillingSnapshotSubscription[]
      | null;
    recoveryState?: PaymentRecoveryState;
    /** Wins over the default classes: they sit in the `creem-base:` layer. */
    class?: string;
    /** Drop the default classes, keeping only `class`. */
    unstyled?: boolean;
    labels?: BillingLabels;
  }

  let {
    snapshot = null,
    subscriptions = undefined,
    recoveryState: externalState = undefined,
    class: className = "",
    unstyled = false,
    labels = defaultBillingLabels,
  }: Props = $props();

  const state = $derived.by<PaymentRecoveryState>(() => {
    if (externalState) return externalState;
    if (subscriptions !== undefined) {
      return derivePaymentRecoveryState(subscriptions);
    }
    if (snapshot) {
      return snapshot.paymentRecoveryState;
    }
    return "none";
  });

  const isBlocked = $derived(state === "blocked");
  const show = $derived(state !== "none");
</script>

{#if show}
  <div
    role="alert"
    class={partClass(
      unstyled,
      `${paymentBannerClasses.root} ${
        isBlocked ? paymentBannerClasses.blocked : paymentBannerClasses.warning
      }`,
      className,
    )}
  >
    {#if isBlocked}
      {labels.paymentRecovery.blocked}
    {:else}
      {labels.paymentRecovery.warning}
    {/if}
  </div>
{/if}
