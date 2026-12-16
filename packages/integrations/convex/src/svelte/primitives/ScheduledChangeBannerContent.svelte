<!--
  @component
  Notice for a scheduled cancellation or an app-side period-end update.

  Inside a connected provider, pass `subscriptionId` and the widget derives the
  period, the pending update, its label, and the undo/resume handlers from the
  billing model. The remaining props are overrides for unconnected use.
-->
<script lang="ts">
  import {
    partClass,
    scheduledBannerClasses,
  } from "../../core/planCardClasses.js";
  /* global $props, $derived */
  import { getContext } from "svelte";
  import { useConvexClient, useQuery } from "convex-svelte";
  import {
    BILLING_GATE_CONTEXT_KEY,
    type BillingGateContextValue,
  } from "../billingGateContext.js";
  import { expectedEntityArg } from "../../core/billingGate.js";
  import {
    type BillingDateFormatInput,
    type BillingLabels,
    type BillingCurrencyFormatInput,
    resolveBillingI18n,
  } from "../../core/i18n.js";
  import {
    findPlanById,
    findPlanByProductId,
    normalizePlanCatalog,
  } from "../../core/catalog.js";
  import { formatPriceWithInterval } from "../../core/display.js";
  import {
    CREEM_CONVEX_CONTEXT_KEY,
    type CreemConvexContextValue,
  } from "../creemConvexContext.js";
  import type {
    ConnectedBillingModel,
    ConnectedProduct,
  } from "../widgets/types.js";

  type BannerScheduledUpdate = {
    effectiveAt?: unknown;
    targetProductId?: string;
    targetPlanId?: string;
    targetUnits?: number;
  };

  interface Props {
    subscriptionId?: string;
    cancelAtPeriodEnd?: boolean;
    currentPeriodEnd?: string | null;
    scheduledUpdate?: BannerScheduledUpdate | null;
    className?: string;
    /** Drop the built-in classes, keeping only `className`. */
    unstyled?: boolean;
    isLoading?: boolean;
    onResume?: () => void;
    onUndoUpdate?: () => void;
    scheduledUpdateLabel?: string | null;
    labels?: BillingLabels;
    formatDate?: (input: BillingDateFormatInput) => string;
    formatCurrency?: (input: BillingCurrencyFormatInput) => string;
  }

  let {
    subscriptionId = undefined,
    cancelAtPeriodEnd = undefined,
    currentPeriodEnd = undefined,
    scheduledUpdate = undefined,
    className = "",
    unstyled = false,
    isLoading = false,
    onResume = undefined,
    onUndoUpdate = undefined,
    scheduledUpdateLabel = undefined,
    labels = undefined,
    formatDate = undefined,
    formatCurrency = undefined,
  }: Props = $props();
  const base = (classes: string) => (unstyled ? "" : classes);

  const provider = getContext<CreemConvexContextValue | undefined>(
    CREEM_CONVEX_CONTEXT_KEY,
  );
  // Inside a `Subscription.Root`, the handlers derived here follow its scope
  // and resume permission, and send through its gate; outside one, the
  // banner derives them from the provider alone.
  const rootGate = getContext<BillingGateContextValue | undefined>(
    BILLING_GATE_CONTEXT_KEY,
  );
  // The entity on screen: the enclosing root's, else this banner's own model.
  const shownEntityId = () =>
    rootGate ? rootGate.displayedEntityId() : model?.snapshot?.entityId;
  const sendForDefaultEntity = (request: () => Promise<unknown>) =>
    rootGate
      ? rootGate.gate.send(
          { startedFor: rootGate.gate.entityId(), bills: undefined },
          request,
        )
      : request();
  const client = provider ? useConvexClient() : null;
  const billingModelQuery = provider?.api.uiModel
    ? useQuery(provider.api.uiModel, () =>
        subscriptionId &&
        (cancelAtPeriodEnd === undefined ||
          currentPeriodEnd === undefined ||
          scheduledUpdate === undefined ||
          scheduledUpdateLabel === undefined)
          ? {}
          : "skip",
      )
    : null;
  let defaultActionLoading = $state(false);

  const model = $derived(
    (billingModelQuery?.data ?? null) as ConnectedBillingModel | null,
  );
  const providerI18n = $derived(resolveBillingI18n(provider?.i18n));
  const resolvedLabels = $derived(labels ?? providerI18n.labels);
  const resolvedFormatDate = $derived(formatDate ?? providerI18n.formatDate);
  const resolvedFormatCurrency = $derived(
    formatCurrency ?? providerI18n.formatCurrency,
  );
  const canResume = $derived(
    provider?.permissions?.canResumeSubscription !== false,
  );
  const resumeRef = $derived(provider?.api.subscriptions?.resume);
  const cancelScheduledUpdateRef = $derived(
    provider?.api.subscriptions?.cancelScheduledUpdate,
  );

  const matchedSubscription = $derived(
    subscriptionId
      ? ((model?.activeSubscriptions ?? []).find(
          (subscription) => subscription.id === subscriptionId,
        ) ?? null)
      : null,
  );
  const matchedScheduledUpdate = $derived(
    subscriptionId
      ? ((model?.scheduledSubscriptionUpdates ?? []).find(
          (update) => update.subscriptionId === subscriptionId,
        ) ?? null)
      : null,
  );
  const normalizedCatalog = $derived(
    normalizePlanCatalog(model?.catalog ?? provider?.catalog),
  );
  const allProducts = $derived(model?.allProducts ?? []);
  const resolvedCancelAtPeriodEnd = $derived(
    cancelAtPeriodEnd ?? matchedSubscription?.cancelAtPeriodEnd ?? false,
  );
  const resolvedCurrentPeriodEnd = $derived(
    currentPeriodEnd ?? matchedSubscription?.currentPeriodEnd ?? null,
  );
  const resolvedScheduledUpdate = $derived<BannerScheduledUpdate | null>(
    scheduledUpdate === undefined ? matchedScheduledUpdate : scheduledUpdate,
  );
  const hasScheduledUpdate = $derived(resolvedScheduledUpdate != null);
  const show = $derived(
    resolvedCancelAtPeriodEnd || hasScheduledUpdate,
  );
  const resolvedIsLoading = $derived(isLoading || defaultActionLoading);
  const rootAllowsResume = $derived(
    !rootGate ||
      (rootGate.gate.allowsDefaultEntity() && rootGate.allowsDefaultResume()),
  );
  // A derived resume or undo acts on the default entity's billing, so it's
  // offered only when it's tied to what the banner shows: a `subscriptionId`,
  // which the server accepts only for the entity it bills, or the enclosing
  // root's entity, sent as `expectedEntityId`. A standalone banner shown from
  // explicit props alone knows neither, so it only calls the app's handlers.
  const tiedToShownState = $derived(
    Boolean(subscriptionId) || shownEntityId() !== undefined,
  );
  const defaultResume = $derived(
    !onResume && resumeRef && canResume && rootAllowsResume && tiedToShownState
      ? resumeSubscription
      : undefined,
  );
  const defaultUndoUpdate = $derived(
    !onUndoUpdate &&
      cancelScheduledUpdateRef &&
      canResume &&
      rootAllowsResume &&
      tiedToShownState
      ? cancelScheduledUpdate
      : undefined,
  );
  const resolvedOnResume = $derived(onResume ?? defaultResume);
  const resolvedOnUndoUpdate = $derived(onUndoUpdate ?? defaultUndoUpdate);
  const resolvedPeriodEnd = $derived(
    hasScheduledUpdate &&
      typeof resolvedScheduledUpdate?.effectiveAt === "string"
      ? resolvedScheduledUpdate.effectiveAt
      : resolvedCurrentPeriodEnd,
  );
  const formattedPeriodEnd = $derived(
    resolvedPeriodEnd
      ? resolvedFormatDate({
          date: new Date(resolvedPeriodEnd),
        })
      : undefined,
  );
  const resolvedScheduledUpdateLabel = $derived(
    scheduledUpdateLabel === undefined
      ? deriveScheduledUpdateLabel(
          resolvedScheduledUpdate,
          normalizedCatalog,
          allProducts,
        )
      : scheduledUpdateLabel,
  );

  async function resumeSubscription() {
    if (!client || !resumeRef) return;
    defaultActionLoading = true;
    try {
      await sendForDefaultEntity(
        () =>
          client.mutation(resumeRef, {
            ...expectedEntityArg(shownEntityId()),
            ...(subscriptionId ? { subscriptionId } : {}),
          }),
      );
    } catch (error) {
      console.error("Resume subscription failed:", error);
    } finally {
      defaultActionLoading = false;
    }
  }

  async function cancelScheduledUpdate() {
    if (!client || !cancelScheduledUpdateRef) return;
    defaultActionLoading = true;
    try {
      await sendForDefaultEntity(
        () =>
          client.mutation(cancelScheduledUpdateRef, {
            ...expectedEntityArg(shownEntityId()),
            ...(subscriptionId ? { subscriptionId } : {}),
          }),
      );
    } catch (error) {
      console.error("Cancel scheduled subscription update failed:", error);
    } finally {
      defaultActionLoading = false;
    }
  }

  function deriveScheduledUpdateLabel(
    update: BannerScheduledUpdate | null,
    catalog: ReturnType<typeof normalizePlanCatalog>,
    products: ConnectedProduct[],
  ): string | null {
    if (!update) return null;

    if (update.targetProductId) {
      const targetPlan = findPlanByProductId(catalog, update.targetProductId);
      const price = formatPriceWithInterval(
        update.targetProductId,
        products,
        resolvedLabels,
        resolvedFormatCurrency,
      );
      const title =
        targetPlan?.title ??
        products.find((product) => product.id === update.targetProductId)
          ?.name ??
        resolvedLabels.subscription.newPlan;
      return price ? `${title} \u00b7 ${price}` : title;
    }

    if (update.targetPlanId) {
      const targetPlan = findPlanById(catalog, update.targetPlanId);
      return targetPlan?.title ?? update.targetPlanId;
    }

    if (update.targetUnits !== undefined) {
      return resolvedLabels.subscription.unitCount(update.targetUnits);
    }

    return null;
  }
</script>

{#if show}
  <div
    class={partClass(unstyled, scheduledBannerClasses.root, className)}
  >
    <div class={base(scheduledBannerClasses.layout)}>
      <div class={base(scheduledBannerClasses.text)}>
        <p class={base(scheduledBannerClasses.title)}>
          {hasScheduledUpdate
            ? resolvedLabels.scheduledChange.updateScheduled
            : resolvedLabels.scheduledChange.cancellationScheduled}
        </p>
        <p class={base(scheduledBannerClasses.description)}>
          {hasScheduledUpdate
            ? resolvedLabels.scheduledChange.updateAtPeriodEnd(formattedPeriodEnd)
            : resolvedLabels.scheduledChange.accessUntilPeriodEnd(formattedPeriodEnd)}
        </p>
        {#if hasScheduledUpdate && resolvedScheduledUpdateLabel}
          <p class={base(scheduledBannerClasses.detail)}>
            {resolvedLabels.scheduledChange.targetUpdate(resolvedScheduledUpdateLabel)}
          </p>
        {/if}
      </div>
      {#if hasScheduledUpdate && resolvedOnUndoUpdate}
        <button
          type="button"
          class={base(scheduledBannerClasses.action)}
          disabled={resolvedIsLoading}
          onclick={resolvedOnUndoUpdate}
        >
          {resolvedIsLoading ? resolvedLabels.scheduledChange.resuming : resolvedLabels.scheduledChange.undoUpdate}
        </button>
      {:else if !hasScheduledUpdate && resolvedOnResume}
        <button
          type="button"
          class={base(scheduledBannerClasses.action)}
          disabled={resolvedIsLoading}
          onclick={resolvedOnResume}
        >
          {resolvedIsLoading ? resolvedLabels.scheduledChange.resuming : resolvedLabels.scheduledChange.undoCancellation}
        </button>
      {/if}
    </div>
  </div>
{/if}
