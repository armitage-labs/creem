<!--
  @component
  Button that sends the customer to the portal to fix a failed payment.

  Pair it with `PaymentRecoveryBanner` or render it on its own.
-->
<script lang="ts">
  import { getContext } from "svelte";
  import { useConvexClient } from "convex-svelte";
  import {
    defaultBillingLabels,
    type BillingLabels,
  } from "../../core/i18n.js";
  import {
    getBillingErrorMessage,
    SHARED_CUSTOMER_ERROR_CODE,
  } from "../../core/convexError.js";
  import {
    CREEM_CONVEX_CONTEXT_KEY,
    type CreemConvexContextValue,
  } from "../creemConvexContext.js";
  import type { CustomerPortalUrlFunction } from "../../core/connectedApi.js";
  import {
    partClass,
    paymentRecoveryButtonClasses,
  } from "../../core/planCardClasses.js";

  interface Props {
    /** Override the provider's `customers.portalUrl` action. */
    portalUrl?: CustomerPortalUrlFunction;
    /** The button's classes; they win over its defaults. */
    class?: string;
    /** The error message's classes; they win over its defaults. */
    errorClass?: string;
    /** Drop the default classes, keeping only `class` and `errorClass`. */
    unstyled?: boolean;
    labels?: BillingLabels;
    children?: import("svelte").Snippet;
  }

  let {
    portalUrl = undefined,
    class: className = "",
    errorClass = "",
    unstyled = false,
    labels = defaultBillingLabels,
    children,
  }: Props = $props();

  const provider = getContext<CreemConvexContextValue | undefined>(
    CREEM_CONVEX_CONTEXT_KEY,
  );
  const resolvedPortalUrl = $derived(
    portalUrl ?? provider?.api?.customers?.portalUrl,
  );

  const client = useConvexClient();
  let isLoading = $state(false);
  let error = $state<string | null>(null);

  const handleClick = async () => {
    const action = resolvedPortalUrl;
    if (!action) return;
    isLoading = true;
    error = null;
    try {
      const result = await client.action(action, {});
      window.location.href = result.url;
    } catch (err) {
      error =
        getBillingErrorMessage(err, labels.portal.failedToOpen, labels.subscription, {
          [SHARED_CUSTOMER_ERROR_CODE]: labels.portal.sharedCustomer,
        });
      isLoading = false;
    }
  };
</script>

{#if resolvedPortalUrl}
  <button
    type="button"
    class={partClass(unstyled, paymentRecoveryButtonClasses.button, className)}
    disabled={isLoading}
    onclick={handleClick}
  >
    {#if isLoading}
      {labels.paymentRecovery.openingPortal}
    {:else if children}
      {@render children()}
    {:else}
      {labels.paymentRecovery.updatePaymentMethod}
    {/if}
  </button>
  {#if error}
    <p
      role="alert"
      class={partClass(unstyled, paymentRecoveryButtonClasses.error, errorClass)}
    >
      {error}
    </p>
  {/if}
{/if}
