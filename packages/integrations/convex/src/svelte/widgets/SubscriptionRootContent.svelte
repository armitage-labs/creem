<script lang="ts">
  import { getContext, onDestroy, setContext, untrack } from "svelte";

  import { Dialog } from "@ark-ui/svelte/dialog";
  import { Portal } from "@ark-ui/svelte/portal";

  import PricingSection from "../primitives/PricingSection.svelte";
  import PlanChoice from "../primitives/PlanChoice.svelte";
  import { choiceCycles, choiceSells } from "../../core/planChoice.js";
  import {
    createBillingGate,
    expectedEntityArg,
  } from "../../core/billingGate.js";
  import {
    BILLING_GATE_CONTEXT_KEY,
    type BillingGateContextValue,
  } from "../billingGateContext.js";
  import SegmentGroup from "../primitives/SegmentGroup.svelte";
  import IntervalSelector from "../primitives/IntervalSelector.svelte";
  import ScheduledChangeBanner from "../primitives/ScheduledChangeBanner.svelte";

  import { useConvexClient, useQuery } from "convex-svelte";
  import {
    SUBSCRIPTION_CONTEXT_KEY,
    type SubscriptionContextValue,
  } from "./subscriptionContext.js";
  import {
    CREEM_CONVEX_CONTEXT_KEY,
    type CreemConvexContextValue,
  } from "../creemConvexContext.js";
  import {
    isCheckoutIntentFor,
    pendingCheckout,
  } from "../../core/pendingCheckout.js";
  import {
    claimPendingCheckout,
    type PendingCheckoutClaim,
  } from "../../core/pendingCheckoutClaim.js";
  import { getConvexErrorMessage } from "../../core/convexError.js";

  import type {
    PlanCatalog,
    UIPlanEntry,
    RecurringCycle,
    AppPlanUpdateBehaviorIntent,
    AppPlanUpdateBehaviorSetting,
    ResolvedUpdateBehavior,
    SupportedRecurringCycle,
    UpdateBehavior,
    UpdateBehaviorIntent,
    UpdateBehaviorSetting,
  } from "../../core/types.js";
  import {
    mergeBillingLabels,
    resolveBillingI18n,
    type BillingI18n,
    type BillingLabelOverrides,
  } from "../../core/i18n.js";
  import {
    mergePlanCatalogs,
    normalizePlanCatalog,
  } from "../../core/catalog.js";
  import {
    buildCatalogRegistrations,
    cyclesForGroup,
    deriveAvailableCycles,
    deriveGroupItems,
    deriveOwnProductIds,
    filterPlansByGroup,
    filterVisiblePlans,
    resolveActiveGroupId,
    resolveActiveOrScheduledPlanIds,
    resolveActivePlanId,
    resolveEffectiveCycle,
    resolveMatchedSubscription,
    resolveUIPlans,
  } from "../../core/subscriptionModel.js";
  import {
    buildUpdateSummary,
    resolveAppPlanUpdateBehavior,
    resolveTargetUpdateBehavior,
  } from "../../core/subscriptionUpdate.js";
  import {
    applyOptimisticSubscriptionUpdate,
    buildSubscriptionUpdateCommand,
  } from "../../core/subscriptionCommands.js";
  import {
    formatPriceWithInterval,
    formatUnitPrice,
    formatUnitPriceBreakdown,
  } from "../../core/display.js";
  import type {
    BillingPermissions,
    CheckoutIntent,
    PlanChangeIntent,
    ConnectedBillingModel,
    SubscriptionGroupRegistration,
    SubscriptionPlanRegistration,
  } from "./types.js";

  interface Props {
    /** Optional local catalog override. Defaults to the catalog from `CreemConvexProvider`. */
    catalog?: PlanCatalog;
    /** Catalog plan IDs to render with the default pricing layout. */
    plans?: readonly string[];
    /** Grouped plan definitions used to render a group selector and group-specific plan sets. */
    groups?: SubscriptionGroupRegistration[];
    /** Initial uncontrolled group value. */
    defaultGroup?: string;
    /** Controlled group value. Pair with `onGroupChange`. */
    group?: string;
    /** Called whenever the active group changes. */
    onGroupChange?: (group: string) => void;
    /** Group selector placement: automatic, hidden, or rendered externally via `Subscription.GroupSelector`. */
    groupSelector?: "auto" | "hidden" | "external";
    /** Initial billing cycle. Defaults to provider `defaultCycle`, then `every-month`. */
    defaultCycle?: RecurringCycle;
    /** Controlled billing cycle. Pair with `onCycleChange`. */
    cycle?: RecurringCycle;
    /** Called whenever the active billing cycle changes. */
    onCycleChange?: (cycle: RecurringCycle) => void;
    /** Interval selector placement: automatic, hidden, or rendered externally via `Subscription.IntervalSelector`. */
    intervalSelector?: "auto" | "hidden" | "external";
    /** Optional badges shown next to billing interval labels, e.g. `{ "every-year": "-20%" }`. */
    cycleBadges?: Partial<Record<SupportedRecurringCycle, string>>;
    /** Local UI permission overrides for this subscription root. */
    permissions?: BillingPermissions;
    /** Wrapper CSS class. */
    class?: string;
    /**
     * Bill this entity instead of the caller's default one, for example an
     * organization the user administers without having switched to it. The
     * generated `uiModel` and `checkouts.create` pass it to your resolver, which
     * must authorize it (`ApiResolveRequest`). Only new checkouts are offered:
     * plan changes, cancellation and unit updates act on the caller's default
     * entity, so they are switched off while this is set.
     */
    entityId?: string;
    /** Checkout success URL override. Defaults to Creem product success URL, then the current page. */
    successUrl?: string;
    /** App-derived quantity for unit-based plans. */
    units?: number;
    /** Show quantity controls on unit-based plan cards. */
    showUnitPicker?: boolean;
    /** Preferred number of pricing columns. `"auto"` derives this from the visible plan count. */
    columns?: "auto" | 1 | 2 | 3 | 4;
    /** Paid subscription update behavior for paid-to-paid plan switches and unit changes. */
    updateBehavior?: UpdateBehaviorSetting;
    /** Cancellation behavior for paid-to-app-owned plan switches. */
    appPlanUpdateBehavior?: AppPlanUpdateBehaviorSetting;
    /** Remove built-in classes from compound subscription pieces. */
    unstyled?: boolean;
    /**
     * Default layout without children: `"cards"`, a card and a button per plan,
     * or `"choice"`, the plans as one single choice with one checkout button
     * (`PlanChoice`), for a checkout that only buys. `"choice"` offers no plan
     * switch or cancellation.
     */
    layout?: "cards" | "choice";
    /** Optional checkout guard for this root. Overrides provider guard. */
    onBeforeCheckout?: (intent: CheckoutIntent) => Promise<boolean> | boolean;
    /** Optional paid-plan-change guard for this root. Overrides provider guard. */
    onBeforePlanChange?: (intent: PlanChangeIntent) => Promise<boolean> | boolean;
    /** Optional app-owned-plan activation guard for this root. Overrides provider guard. */
    onBeforePlanActivation?: (intent: { planId: string }) => Promise<boolean> | boolean;
    /** Local subscription label overrides. */
    labels?: BillingLabelOverrides;
    /** Local locale, labels, or formatter overrides. */
    i18n?: BillingI18n;
    /** Optional compound subscription markup. When omitted, default pricing cards render. */
    children?: import("svelte").Snippet;
  }

  let {
    catalog = undefined,
    plans: planIds = undefined,
    groups: explicitGroups = undefined,
    defaultGroup = undefined,
    group = undefined,
    onGroupChange = undefined,
    groupSelector = "auto",
    defaultCycle = undefined,
    cycle = undefined,
    onCycleChange = undefined,
    intervalSelector = "auto",
    cycleBadges = undefined,
    permissions = undefined,
    class: className = "",
    entityId = undefined,
    successUrl = undefined,
    units = undefined,
    showUnitPicker = false,
    columns = "auto",
    updateBehavior = undefined,
    appPlanUpdateBehavior = undefined,
    unstyled = false,
    layout = "cards",
    onBeforeCheckout = undefined,
    onBeforePlanChange = undefined,
    onBeforePlanActivation = undefined,
    labels: labelOverrides = undefined,
    i18n = undefined,
    children,
  }: Props = $props();

  const provider = getContext<CreemConvexContextValue | undefined>(
    CREEM_CONVEX_CONTEXT_KEY,
  );
  const resolvedApi = provider?.api;
  if (!resolvedApi) {
    throw new Error(
      "Subscription.Root must be rendered inside <CreemConvexProvider>.",
    );
  }

  const resolvedDefaultCycle = $derived(
    defaultCycle ?? provider?.defaultCycle ?? "every-month",
  );
  const resolvedPermissions = $derived(permissions ?? provider?.permissions);
  const resolvedOnBeforeCheckout = $derived(
    onBeforeCheckout ?? provider?.onBeforeCheckout,
  );
  const resolvedOnBeforePlanChange = $derived(
    onBeforePlanChange ?? provider?.onBeforePlanChange,
  );
  const resolvedOnBeforePlanActivation = $derived(
    onBeforePlanActivation ?? provider?.onBeforePlanActivation,
  );
  const resolvedI18n = $derived.by(() => {
    const providerI18n = resolveBillingI18n(provider?.i18n);
    return {
      locale: i18n?.locale ?? providerI18n.locale,
      labels: mergeBillingLabels(
        labelOverrides,
        mergeBillingLabels(i18n?.labels, providerI18n.labels),
      ),
      formatCurrency: i18n?.formatCurrency ?? providerI18n.formatCurrency,
      formatDate: i18n?.formatDate ?? providerI18n.formatDate,
    };
  });

  // A named entity gets checkouts only: the subscription mutations resolve
  // the caller's default entity and take no entity of their own.
  const namesEntity = $derived(entityId !== undefined);
  const canChange = $derived(
    !namesEntity && resolvedPermissions?.canChangeSubscription !== false,
  );
  const canCancel = $derived(
    !namesEntity && resolvedPermissions?.canCancelSubscription !== false,
  );
  const canResume = $derived(
    !namesEntity && resolvedPermissions?.canResumeSubscription !== false,
  );

  const client = useConvexClient();

  const billingUiModelRef = resolvedApi.uiModel;
  const checkoutLinkRef = resolvedApi.checkouts.create;
  const updateRef = resolvedApi.subscriptions?.update;
  const cancelRef = resolvedApi.subscriptions?.cancel;
  const resumeRef = resolvedApi.subscriptions?.resume;
  const cancelScheduledUpdateRef =
    resolvedApi.subscriptions?.cancelScheduledUpdate;
  const activateAppPlanRef = resolvedApi.plans?.activate;

  const billingModelQuery = useQuery(billingUiModelRef, () =>
    entityId !== undefined ? { entityId } : {},
  );
  const model = $derived(
    (billingModelQuery.data ?? null) as ConnectedBillingModel | null,
  );
  const resolvedCatalog = $derived.by(() =>
    mergePlanCatalogs(model?.catalog, provider?.catalog, catalog),
  );

  let selectedCycle = $state<RecurringCycle>(
    untrack(() => resolvedDefaultCycle),
  );
  let selectedGroupId = $state<string | null>(
    untrack(() => defaultGroup ?? null),
  );
  let isActionLoading = $state(false);
  // Guards the billing mutations against double submission. Plain variable, not
  // $state: it must update synchronously so a second click landing before the
  // next render is rejected.
  let actionInFlight = false;
  let actionError = $state<string | null>(null);
  let updateDialogOpen = $state(false);
  let pendingUpdate = $state<
    | {
        kind: "plan-switch";
        plan: UIPlanEntry;
        productId?: string;
        appPlanId?: string;
        units?: number;
      }
    | { kind: "unit-update"; units: number }
    | null
  >(null);
  let registeredPlans = $state<SubscriptionPlanRegistration[]>([]);
  let cancelDialogOpen = $state(false);

  // A dialog opened for one entity never confirms for another: the
  // subscription commands act on the caller's default entity, so a change of
  // `entityId` closes them. The confirmations recheck their permission too.
  let dialogEntityId = untrack(() => entityId);
  $effect(() => {
    const current = entityId;
    untrack(() => {
      if (current === dialogEntityId) return;
      dialogEntityId = current;
      cancelDialogOpen = false;
      updateDialogOpen = false;
      pendingUpdate = null;
    });
  });

  const contextValue: SubscriptionContextValue = {
    registerPlan: (plan) => {
      registeredPlans = [
        ...registeredPlans.filter(
          (candidate) => candidate.planId !== plan.planId,
        ),
        plan,
      ];
      return () => {
        registeredPlans = registeredPlans.filter(
          (candidate) => candidate.planId !== plan.planId,
        );
      };
    },
    getPlan: (planId) => plans.find((plan) => plan.planId === planId),
    isPlanVisible: (planId) =>
      visiblePlans.some((plan) => plan.planId === planId),
    getSelectedCycle: () => effectiveCycle,
    getActivePlanId: () => activePlanId,
    getProducts: () => allProducts,
    getSubscriptionProductId: () => localSubscriptionProductId,
    getSubscriptionStatus: () => localSubscriptionState,
    getSubscriptionTrialEnd: () => matchedSubscription?.trialEnd ?? null,
    getScheduledUpdate: () => localScheduledUpdate,
    getScheduledEffectiveDate: () => formattedScheduledEffectiveDate,
    getSubscribedUnits: () => localSubscribedUnits,
    getUnits: () => units,
    getShowUnitPicker: () => showUnitPicker,
    getReserveTrialCaption: () =>
      visiblePlans.some((candidate) => (candidate.trialDays ?? 0) > 0),
    getIsGroupSubscribed: () => ownsActiveSubscription,
    getDisableCheckout: () => !canCheckout,
    getDisableSwitch: () => !canChange,
    getDisableUnits: () => !canUpdateUnits,
    getUnstyled: () => unstyled,
    getColumns: () => columns,
    getLabels: () => resolvedI18n.labels,
    getCycleBadge: (cycle) => cycleBadges?.[cycle],
    formatCurrency: (input) => resolvedI18n.formatCurrency(input),
    formatDate: (input) => resolvedI18n.formatDate(input),
    checkout: (payload) => handlePricingCheckout(payload),
    switchPlan: (payload) => requestSwitchPlan(payload),
    get updateUnits() {
      return updateRef && canUpdateSubscribedUnits
        ? (payload: { units: number }) => handleUpdateUnits(payload)
        : undefined;
    },
    get cancelSubscription() {
      return cancelRef &&
        canCancel &&
        ownsActiveSubscription &&
        !localCancelAtPeriodEnd
        ? () => openCancelDialog()
        : undefined;
    },
    groupItems: () => groupItems,
    activeGroupId: () => activeGroupId,
    setGroup: (nextGroup) => handleGroupChange(nextGroup),
    availableCycles: () => availableCycles,
    setCycle: (nextCycle) => {
      const nextEffectiveCycle =
        availableCycles.length === 0 || availableCycles.includes(nextCycle)
          ? nextCycle
          : (availableCycles[0] ?? nextCycle);
      selectedCycle = nextEffectiveCycle;
      onCycleChange?.(nextEffectiveCycle);
    },
  };

  setContext(SUBSCRIPTION_CONTEXT_KEY, contextValue);

  // Every billing mutation and checkout of this root, and of a banner or
  // `Product.Root` inside it, goes through this gate: a call goes out only
  // while the root still bills the entity it was started for (see
  // `createBillingGate`).
  // Closed once the root is gone: a checkout still awaiting its guard then
  // sends nothing.
  let destroyed = false;
  // The saved intent this root is resuming, released when it's destroyed so
  // the next root can resume it.
  let resumeClaim: PendingCheckoutClaim | null = null;
  // A root resumes a saved intent once: the effect below re-runs on every
  // billing model update.
  let resumeHandled = false;
  onDestroy(() => {
    destroyed = true;
    resumeClaim?.release();
  });
  const billingGate = createBillingGate(
    () => entityId,
    () => !destroyed,
  );
  // The entity the root shows, sent as `expectedEntityId` so the server
  // refuses a call that would bill another one (see `expectedEntityArgs`).
  const displayedEntityId = $derived(model?.snapshot?.entityId);
  setContext<BillingGateContextValue>(BILLING_GATE_CONTEXT_KEY, {
    gate: billingGate,
    allowsDefaultResume: () => canResume,
    displayedEntityId: () => displayedEntityId,
    purchaseOnly: () => entityId !== undefined,
  });
  // The entity a dialog was opened for, which its confirmation is sent for.
  let dialogScope: { startedFor?: string; expectedEntityId?: string } = {};

  const canCheckout = $derived(
    !model?.user && resolvedOnBeforeCheckout != null
      ? true
      : resolvedPermissions?.canCheckout !== false,
  );
  const canUpdateUnits = $derived(
    !model?.user && resolvedOnBeforeCheckout != null
      ? true
      : resolvedPermissions?.canUpdateUnits !== false,
  );
  // Updating a subscription's units is a subscription mutation, so a named
  // entity doesn't get it; choosing units for a new checkout stays.
  const canUpdateSubscribedUnits = $derived(!namesEntity && canUpdateUnits);
  const snapshot = $derived(model?.snapshot ?? null);

  $effect(() => {
    if (!model?.user) return;
    untrack(() => {
      const pending = pendingCheckout.peek();
      // An intent saved for another entity is left for the root that bills it.
      if (resumeHandled) return;
      if (!pending || !isCheckoutIntentFor(pending, entityId)) return;
      // Another root on the page is resuming it already.
      const claim = claimPendingCheckout(pending);
      if (!claim) return;
      resumeHandled = true;
      const active = model!.activeSubscriptions ?? [];
      // With the cards, a subscriber's checkout would be a plan switch, so the
      // intent is dropped; the choice only buys, so it resumes when the
      // choice would sell that product now (no active subscription to its
      // tier).
      if (
        layout === "choice" && !children
          ? !choiceSells(visiblePlans, pending.productId, subscribedProductIds)
          : active.length > 0
      ) {
        claim.settle();
        return;
      }
      resumeClaim = claim;
      startCheckout(
        pending.productId,
        pending.units,
        pending.expectedEntityId,
        claim,
      );
    });
  });

  const allProducts = $derived(model?.allProducts ?? []);
  const normalizedCatalog = $derived(normalizePlanCatalog(resolvedCatalog));

  const catalogRegistrations = $derived(
    buildCatalogRegistrations({ groups: explicitGroups, planIds }),
  );

  const plans = $derived(
    resolveUIPlans({
      registrations: [...catalogRegistrations, ...registeredPlans],
      catalog: normalizedCatalog,
      products: allProducts,
    }),
  );

  const groupItems = $derived(
    deriveGroupItems({ groups: explicitGroups, plans }),
  );

  const requestedGroupId = $derived(group ?? selectedGroupId ?? defaultGroup ?? null);
  const activeGroupId = $derived(
    resolveActiveGroupId({ groupItems, requestedGroupId }),
  );

  const groupedPlans = $derived(
    filterPlansByGroup({ plans, groupItems, activeGroupId }),
  );

  // Product IDs owned by this root's plans, and the subscription that matches.
  const ownProductIds = $derived(deriveOwnProductIds(plans));

  const matchedSubscription = $derived(
    resolveMatchedSubscription({ model, ownProductIds }),
  );

  const ownsActiveSubscription = $derived(matchedSubscription != null);
  const localSubscriptionProductId = $derived(
    matchedSubscription?.productId ?? null,
  );
  const localCancelAtPeriodEnd = $derived(
    matchedSubscription?.cancelAtPeriodEnd ?? false,
  );
  const localCurrentPeriodEnd = $derived(
    matchedSubscription?.currentPeriodEnd ?? null,
  );
  const formattedCancelPeriodEnd = $derived.by(() => {
    if (!localCurrentPeriodEnd) return undefined;
    const date = new Date(localCurrentPeriodEnd);
    if (Number.isNaN(date.getTime())) return undefined;
    return resolvedI18n.formatDate({ date });
  });
  const cancelDescription = $derived(
    resolvedI18n.labels.subscription.dialogs.cancelDescription({
      formattedDate: formattedCancelPeriodEnd,
    }),
  );
  const localSubscriptionState = $derived(matchedSubscription?.status ?? null);
  const localSubscribedUnits = $derived(matchedSubscription?.units ?? null);
  const localScheduledUpdate = $derived(
    (model?.scheduledSubscriptionUpdates ?? []).find(
      (update) => update.subscriptionId === matchedSubscription?.id,
    ) ?? null,
  );
  const formattedScheduledEffectiveDate = $derived.by(() => {
    if (!localScheduledUpdate?.effectiveAt) return null;
    const date = new Date(localScheduledUpdate.effectiveAt);
    if (Number.isNaN(date.getTime())) return null;
    return resolvedI18n.formatDate({ date });
  });

  const activePlanId = $derived(
    resolveActivePlanId({
      model,
      plans,
      subscriptionProductId: localSubscriptionProductId,
    }),
  );

  const activeOrScheduledPlanIds = $derived(
    resolveActiveOrScheduledPlanIds({
      model,
      plans,
      subscriptionProductId: localSubscriptionProductId,
    }),
  );

  const visiblePlans = $derived(
    filterVisiblePlans({
      groupedPlans,
      allPlans: plans,
      model,
      activePlanId,
      activeOrScheduledPlanIds,
    }),
  );

  // The single choice sells only mapped products, so its cycles (`custom`
  // included) come from those, and it never opens on an empty cycle.
  // Every active subscription's product, so the choice never sells a second
  // subscribed tier again.
  const subscribedProductIds = $derived(
    (model?.activeSubscriptions ?? []).map(
      (subscription) => subscription.productId,
    ),
  );
  const availableCycles = $derived(
    layout === "choice" && !children
      ? choiceCycles(visiblePlans, subscribedProductIds)
      : deriveAvailableCycles(visiblePlans),
  );

  const effectiveCycle = $derived(
    resolveEffectiveCycle({
      availableCycles,
      requestedCycle: cycle ?? selectedCycle,
    }),
  );

  function getProductPrice(productId?: string | null) {
    return productId
      ? (allProducts.find((product) => product.id === productId)?.price ?? null)
      : null;
  }

  function getPlanForProduct(productId?: string | null) {
    return productId
      ? (plans.find((plan) =>
          Object.values(plan.creemProductIds ?? {}).includes(productId),
        ) ?? null)
      : null;
  }

  function resolveUpdateBehavior(
    update:
      | {
          kind: "plan-switch";
          plan: UIPlanEntry;
          productId?: string;
          appPlanId?: string;
          units?: number;
        }
      | { kind: "unit-update"; units: number },
  ): ResolvedUpdateBehavior {
    const currentPlan = getPlanForProduct(localSubscriptionProductId);

    if (update.kind === "plan-switch" && update.appPlanId) {
      if (typeof appPlanUpdateBehavior !== "function") {
        return resolveAppPlanUpdateBehavior(appPlanUpdateBehavior);
      }
      const intent: AppPlanUpdateBehaviorIntent = {
        kind: "plan-switch",
        target: "app-plan",
        fromPlanId: activePlanId,
        toPlanId: update.plan.planId,
        fromPlan: currentPlan,
        toPlan: update.plan,
        fromProductId: localSubscriptionProductId,
        toProductId: update.productId ?? null,
        fromPrice: getProductPrice(localSubscriptionProductId),
        toPrice: getProductPrice(update.productId),
        currentUnits: localSubscribedUnits,
        targetUnits: update.units,
        appPlanId: update.appPlanId,
      };
      return resolveAppPlanUpdateBehavior(appPlanUpdateBehavior(intent));
    }

    const applyTargetRules = (behavior: UpdateBehavior | undefined) =>
      resolveTargetUpdateBehavior(behavior, {});

    if (typeof updateBehavior !== "function") {
      return applyTargetRules(updateBehavior);
    }

    const intent: UpdateBehaviorIntent =
      update.kind === "plan-switch"
        ? {
            kind: "plan-switch",
            target: "paid-plan",
            fromPlanId: activePlanId,
            toPlanId: update.plan.planId,
            fromPlan: currentPlan,
            toPlan: update.plan,
            fromProductId: localSubscriptionProductId,
            toProductId: update.productId ?? null,
            fromPrice: getProductPrice(localSubscriptionProductId),
            toPrice: getProductPrice(update.productId),
            currentUnits: localSubscribedUnits,
            targetUnits: update.units,
          }
        : {
            kind: "unit-update",
            target: "units",
            fromPlanId: activePlanId,
            fromPlan: currentPlan,
            fromProductId: localSubscriptionProductId,
            toProductId: localSubscriptionProductId,
            fromPrice: getProductPrice(localSubscriptionProductId),
            toPrice: getProductPrice(localSubscriptionProductId),
            currentUnits: localSubscribedUnits,
            targetUnits: update.units,
          };
    return applyTargetRules(updateBehavior(intent));
  }

  const getFallbackSuccessUrl = (): string | undefined => {
    if (typeof window === "undefined") return undefined;
    return `${window.location.origin}${window.location.pathname}`;
  };

  const getPreferredTheme = (): "light" | "dark" => {
    if (typeof window === "undefined") return "light";
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  };

  function getCyclesForGroup(groupId: string | null) {
    return cyclesForGroup({
      plans,
      groupItems,
      groupId,
      model,
      activePlanId,
      activeOrScheduledPlanIds,
      ...(layout === "choice" && !children
        ? {
            cyclesOf: (groupPlans: readonly UIPlanEntry[]) =>
              choiceCycles(groupPlans, subscribedProductIds),
          }
        : {}),
    });
  }

  // Both the built-in selector and `Subscription.GroupSelector` go through this,
  // so a group change always clamps the cycle first. Skipping the clamp leaves a
  // controlled parent believing the old interval is still selected when it is
  // not available in the new group.
  function handleGroupChange(nextGroup: string) {
    clampCycleForGroup(nextGroup);
    selectedGroupId = nextGroup;
    onGroupChange?.(nextGroup);
  }

  function clampCycleForGroup(groupId: string | null) {
    const targetCycles = getCyclesForGroup(groupId);
    const requestedCycle = cycle ?? selectedCycle;
    if (
      targetCycles.length === 0 ||
      targetCycles.includes(requestedCycle)
    ) {
      return;
    }
    const nextCycle = targetCycles[0];
    if (!nextCycle) return;
    if (cycle == null) {
      selectedCycle = nextCycle;
    }
    onCycleChange?.(nextCycle);
  }

  const startCheckout = async (
    productId: string,
    checkoutUnits?: number,
    savedExpectedEntityId?: string,
    // A resumed saved intent: used once the checkout is sent or the guard
    // declines it, and left for the next root otherwise.
    resumed?: PendingCheckoutClaim,
  ) => {
    if (actionInFlight) {
      resumed?.release();
      return;
    }
    // The entity is fixed when the person chooses, so a guard that awaits
    // (sign-in, terms) can't move the checkout to another one.
    const checkoutEntityId = entityId;
    // A resumed intent keeps the entity shown when it was saved.
    const checkoutExpectedEntityId = savedExpectedEntityId ?? displayedEntityId;
    if (resolvedOnBeforeCheckout) {
      let proceed: boolean;
      try {
        proceed = await resolvedOnBeforeCheckout({
          productId,
          units: checkoutUnits,
          ...(checkoutEntityId !== undefined
            ? { entityId: checkoutEntityId }
            : {}),
          ...expectedEntityArg(checkoutExpectedEntityId),
        });
      } catch (error) {
        resumed?.release();
        actionError = getConvexErrorMessage(
          error,
          resolvedI18n.labels.subscription.checkoutFailed,
        );
        return;
      }
      if (!proceed) {
        resumed?.settle();
        return;
      }
    }
    if (actionInFlight) {
      resumed?.release();
      return;
    }
    actionInFlight = true;
    isActionLoading = true;
    actionError = null;
    try {
      const { url } = await billingGate.send(
        { startedFor: checkoutEntityId, bills: checkoutEntityId },
        () => {
          resumed?.settle();
          return client.action(checkoutLinkRef, {
            productId,
            ...(checkoutEntityId !== undefined
              ? { entityId: checkoutEntityId }
              : {}),
            ...expectedEntityArg(checkoutExpectedEntityId),
            ...(successUrl ? { successUrl } : {}),
            fallbackSuccessUrl: getFallbackSuccessUrl(),
            theme: getPreferredTheme(),
            ...(checkoutUnits != null ? { units: checkoutUnits } : {}),
          });
        },
      );
      // Suppress Convex client's beforeunload dialog during checkout redirect.
      // Convex registers via addEventListener, so onbeforeunload=null has no effect.
      // A capture-phase listener fires before non-capture listeners on the same target
      // in modern browsers, and stopImmediatePropagation() blocks all subsequent handlers.
      window.addEventListener(
        "beforeunload",
        (e) => {
          e.stopImmediatePropagation();
        },
        { capture: true, once: true },
      );
      window.location.href = url;
    } catch (error) {
      // Refused before it was sent (the root is gone, or bills another entity
      // now): the intent stays saved. No-op once it was sent.
      resumed?.release();
      actionError = getConvexErrorMessage(
        error,
        resolvedI18n.labels.subscription.checkoutFailed,
      );
    } finally {
      actionInFlight = false;
      isActionLoading = false;
    }
  };

  const handlePricingCheckout = async (payload: {
    plan: UIPlanEntry;
    productId: string;
    units?: number;
  }) => {
    await startCheckout(payload.productId, payload.units);
  };

  const activateAppPlan = async (
    appPlanId: string,
    startedFor: string | undefined,
    expectedEntityId: string | undefined,
  ) => {
    if (!canChange) return;
    actionError = null;
    try {
      if (!activateAppPlanRef) return;
      await billingGate.send(
        { startedFor, bills: undefined },
        () =>
          client.mutation(activateAppPlanRef, {
            planId: appPlanId,
            ...expectedEntityArg(expectedEntityId),
          }),
      );
    } catch (err) {
      actionError = getConvexErrorMessage(
        err,
        resolvedI18n.labels.subscription.switchFailed,
      );
    }
  };

  const requestSwitchPlan = async (payload: {
    plan: UIPlanEntry;
    productId?: string;
    appPlanId?: string;
    units?: number;
  }) => {
    if (!canChange) return;
    const requestedEntityId = entityId;
    const requestedExpectedEntityId = displayedEntityId;
    // Consent gate: onBeforePlanChange
    if (resolvedOnBeforePlanChange) {
      const proceed = await resolvedOnBeforePlanChange({
        fromPlanId: activePlanId,
        toPlanId: payload.plan.planId,
        productId: payload.productId,
        appPlanId: payload.appPlanId,
        units: payload.units,
      });
      if (!proceed) return;
    }
    const appPlanId = payload.appPlanId;
    // Consent gate: onBeforePlanActivation
    if (resolvedOnBeforePlanActivation && appPlanId) {
      const proceed = await resolvedOnBeforePlanActivation({
        planId: appPlanId,
      });
      if (!proceed) return;
    }
    // The guards await: act only if the root still has the same scope and
    // permission once they resolve.
    // The guards await: the permission may be gone once they resolve. The
    // gate refuses the call itself if the scope changed meanwhile.
    if (!canChange) return;
    if (appPlanId && !matchedSubscription?.id && activateAppPlanRef) {
      await activateAppPlan(
        appPlanId,
        requestedEntityId,
        requestedExpectedEntityId,
      );
      return;
    }
    dialogScope = {
      startedFor: requestedEntityId,
      expectedEntityId: requestedExpectedEntityId,
    };
    pendingUpdate = { kind: "plan-switch", ...payload };
    updateDialogOpen = true;
  };

  const confirmUpdate = async () => {
    if (!pendingUpdate) return;
    // Rechecked here: the root may have been switched to a named entity, or
    // lost the permission, while the dialog was open.
    if (
      pendingUpdate.kind === "unit-update"
        ? !canUpdateSubscribedUnits
        : !canChange
    ) {
      updateDialogOpen = false;
      pendingUpdate = null;
      return;
    }
    if (actionInFlight) return;
    const update = pendingUpdate;
    const selectedUpdateBehavior = resolveUpdateBehavior(update);
    const subId = matchedSubscription?.id;
    updateDialogOpen = false;
    pendingUpdate = null;
    actionError = null;
    // Claimed immediately before the try so a throw above cannot strand the
    // flag and deadlock every later billing action. No await separates this
    // from the guard above, so no second click can interleave.
    actionInFlight = true;
    try {
      if (
        update.kind === "plan-switch" &&
        update.appPlanId &&
        !subId &&
        activateAppPlanRef
      ) {
        await activateAppPlan(
          update.appPlanId,
          dialogScope.startedFor,
          dialogScope.expectedEntityId,
        );
        return;
      }
      if (!updateRef) return;
      const command = buildSubscriptionUpdateCommand({
        input:
          update.kind === "unit-update"
            ? { kind: "units", units: update.units }
            : update.appPlanId
              ? { kind: "app-plan", appPlanId: update.appPlanId }
              : { kind: "plan", productId: update.productId! },
        subscriptionId: subId,
        updateBehavior: selectedUpdateBehavior,
      });
      const scope = dialogScope;
      await billingGate.send(
        { startedFor: scope.startedFor, bills: undefined },
        () =>
          client.mutation(
            updateRef,
            { ...command, ...expectedEntityArg(scope.expectedEntityId) },
            {
            optimisticUpdate: (store) => {
              const current = store.getQuery(billingUiModelRef, {});
              if (!current) return;
              const now = new Date().toISOString();
              store.setQuery(
                billingUiModelRef,
                {},
                applyOptimisticSubscriptionUpdate({
                  model: current as ConnectedBillingModel,
                  command,
                  subscriptionId: subId,
                  currentPeriodEnd: matchedSubscription?.currentPeriodEnd,
                  now,
                }),
              );
            },
          }),
      );
    } catch (error) {
      actionError = getConvexErrorMessage(
        error,
        update.kind === "plan-switch"
          ? resolvedI18n.labels.subscription.switchFailed
          : resolvedI18n.labels.subscription.unitUpdateFailed,
      );
    } finally {
      actionInFlight = false;
    }
  };

  const handleUpdateUnits = (payload: { units: number }) => {
    if (!canUpdateSubscribedUnits) return;
    dialogScope = { startedFor: entityId, expectedEntityId: displayedEntityId };
    pendingUpdate = { kind: "unit-update", units: payload.units };
    updateDialogOpen = true;
  };

  const updateSummary = $derived.by(() => {
    if (!pendingUpdate) return null;
    const selectedUpdateBehavior = resolveUpdateBehavior(pendingUpdate);

    if (pendingUpdate.kind === "plan-switch") {
      const currentPlan = plans.find((p) => {
        const pids = p.creemProductIds ? Object.values(p.creemProductIds) : [];
        return localSubscriptionProductId != null && pids.includes(localSubscriptionProductId);
      });
      const currentTitle = currentPlan?.title ?? resolvedI18n.labels.subscription.currentPlan;
      const switchUnits =
        pendingUpdate.units ?? localSubscribedUnits ?? units ?? 1;
      const useUnitBreakdown =
        currentPlan?.pricingModel === "unit" ||
        pendingUpdate.plan.pricingModel === "unit";
      const currentBreakdown = useUnitBreakdown
        ? formatUnitPriceBreakdown(
            localSubscriptionProductId ?? undefined,
            allProducts,
            switchUnits,
            resolvedI18n.labels,
            resolvedI18n.formatCurrency,
          )
        : null;
      const newBreakdown = useUnitBreakdown
        ? pendingUpdate.productId
          ? formatUnitPriceBreakdown(
              pendingUpdate.productId,
              allProducts,
              switchUnits,
              resolvedI18n.labels,
              resolvedI18n.formatCurrency,
            )
          : null
        : null;
      const currentPrice =
        currentBreakdown?.total ??
        formatPriceWithInterval(
          localSubscriptionProductId ?? undefined,
          allProducts,
          resolvedI18n.labels,
          resolvedI18n.formatCurrency,
        );
      const newPrice =
        newBreakdown?.total ??
        (pendingUpdate.productId
          ? formatPriceWithInterval(
              pendingUpdate.productId,
              allProducts,
              resolvedI18n.labels,
              resolvedI18n.formatCurrency,
            )
          : null);
      const currentPriceAmount = getProductPrice(localSubscriptionProductId);
      const newPriceAmount = getProductPrice(pendingUpdate.productId);
      const currentComparisonPrice =
        currentPriceAmount != null && useUnitBreakdown
          ? currentPriceAmount * switchUnits
          : currentPriceAmount;
      const newComparisonPrice =
        newPriceAmount != null && useUnitBreakdown
          ? newPriceAmount * switchUnits
          : newPriceAmount;

      return buildUpdateSummary({
        kind: "plan-switch",
        updateBehavior: selectedUpdateBehavior,
        currentLabel: currentPrice ? `${currentTitle} \u00b7 ${currentPrice}` : currentTitle,
        newLabel: newPrice
          ? `${pendingUpdate.plan.title ?? resolvedI18n.labels.subscription.newPlan} \u00b7 ${newPrice}`
          : (pendingUpdate.plan.title ?? resolvedI18n.labels.subscription.newPlan),
        currentPrice: currentComparisonPrice,
        newPrice: newComparisonPrice,
        currentCaption: currentBreakdown?.calculation ?? null,
        newCaption: newBreakdown?.calculation ?? null,
        currentPeriodEnd: matchedSubscription?.currentPeriodEnd,
        isTrialing: matchedSubscription?.status === "trialing",
        trialEnd: matchedSubscription?.trialEnd,
        labels: resolvedI18n.labels,
        formatDate: resolvedI18n.formatDate,
      });
    }

    const currentUnits = localSubscribedUnits ?? 1;
    const currentPrice = formatUnitPrice(
      localSubscriptionProductId ?? undefined,
      allProducts,
      currentUnits,
      resolvedI18n.labels,
      resolvedI18n.formatCurrency,
    );
    const newPrice = formatUnitPrice(
      localSubscriptionProductId ?? undefined,
      allProducts,
      pendingUpdate.units,
      resolvedI18n.labels,
      resolvedI18n.formatCurrency,
    );
    const unitPriceAmount = getProductPrice(localSubscriptionProductId);

    return buildUpdateSummary({
      kind: "unit-update",
      updateBehavior: selectedUpdateBehavior,
      currentLabel: currentPrice ?? resolvedI18n.labels.subscription.unitCount(currentUnits),
      newLabel: newPrice ?? resolvedI18n.labels.subscription.unitCount(pendingUpdate.units),
      currentPrice: unitPriceAmount != null ? unitPriceAmount * currentUnits : null,
      newPrice: unitPriceAmount != null ? unitPriceAmount * pendingUpdate.units : null,
      currentPeriodEnd: matchedSubscription?.currentPeriodEnd,
      isTrialing: matchedSubscription?.status === "trialing",
      trialEnd: matchedSubscription?.trialEnd,
      labels: resolvedI18n.labels,
      formatDate: resolvedI18n.formatDate,
    });
  });

  const scheduledUpdateLabel = $derived.by(() => {
    if (!localScheduledUpdate) return null;
    if (localScheduledUpdate.targetProductId) {
      const targetPlan = getPlanForProduct(localScheduledUpdate.targetProductId);
      const price = formatPriceWithInterval(
        localScheduledUpdate.targetProductId,
        allProducts,
        resolvedI18n.labels,
        resolvedI18n.formatCurrency,
      );
      const title = targetPlan?.title ?? resolvedI18n.labels.subscription.newPlan;
      return price ? `${title} \u00b7 ${price}` : title;
    }
    if (localScheduledUpdate.targetPlanId) {
      const targetPlan = plans.find(
        (plan) => plan.planId === localScheduledUpdate.targetPlanId,
      );
      return targetPlan?.title ?? localScheduledUpdate.targetPlanId;
    }
    if (localScheduledUpdate.targetUnits !== undefined) {
      return resolvedI18n.labels.subscription.unitCount(
        localScheduledUpdate.targetUnits,
      );
    }
    return null;
  });

  const confirmCancelSubscription = async () => {
    // Rechecked here: see `confirmUpdate`.
    if (!cancelRef || !canCancel) {
      cancelDialogOpen = false;
      return;
    }
    if (actionInFlight) return;
    actionInFlight = true;
    const subId = matchedSubscription?.id;
    cancelDialogOpen = false;
    actionError = null;
    try {
      const scope = dialogScope;
      await billingGate.send(
        { startedFor: scope.startedFor, bills: undefined },
        () =>
          client.mutation(
            cancelRef,
            {
              ...(subId ? { subscriptionId: subId } : {}),
              ...expectedEntityArg(scope.expectedEntityId),
            },
            {
              optimisticUpdate: (store) => {
                const current = store.getQuery(billingUiModelRef, {});
                if (current) {
                  const m = current as ConnectedBillingModel;
                  store.setQuery(
                    billingUiModelRef,
                    {},
                    {
                      ...m,
                      activeSubscriptions: (m.activeSubscriptions ?? []).map((s) =>
                        ownProductIds.has(s.productId)
                          ? { ...s, cancelAtPeriodEnd: true }
                          : s,
                      ),
                    },
                  );
                }
              },
            },
          ),
      );
    } catch (error) {
      actionError = getConvexErrorMessage(
        error,
        resolvedI18n.labels.subscription.cancelFailed,
      );
    } finally {
      actionInFlight = false;
    }
  };

  const resumeSubscription = async () => {
    if (!resumeRef || !canResume) return;
    if (actionInFlight) return;
    const startedFor = entityId;
    const expectedEntityId = displayedEntityId;
    const subId = matchedSubscription?.id;
    actionError = null;
    actionInFlight = true;
    try {
      await billingGate.send(
        { startedFor, bills: undefined },
        () =>
          client.mutation(
            resumeRef,
            {
              ...(subId ? { subscriptionId: subId } : {}),
              ...expectedEntityArg(expectedEntityId),
            },
            {
              optimisticUpdate: (store) => {
                const current = store.getQuery(billingUiModelRef, {});
                if (current) {
                  const m = current as ConnectedBillingModel;
                  store.setQuery(
                    billingUiModelRef,
                    {},
                    {
                      ...m,
                      activeSubscriptions: (m.activeSubscriptions ?? []).map((s) =>
                        ownProductIds.has(s.productId)
                          ? { ...s, cancelAtPeriodEnd: false, status: "active" }
                          : s,
                      ),
                    },
                  );
                }
              },
            },
          ),
      );
    } catch (error) {
      actionError = getConvexErrorMessage(
        error,
        resolvedI18n.labels.subscription.resumeFailed,
      );
    } finally {
      actionInFlight = false;
    }
  };

  const undoScheduledUpdate = async () => {
    if (!cancelScheduledUpdateRef || !canResume) return;
    if (actionInFlight) return;
    const startedFor = entityId;
    const expectedEntityId = displayedEntityId;
    const subId = matchedSubscription?.id;
    actionError = null;
    actionInFlight = true;
    try {
      await billingGate.send(
        { startedFor, bills: undefined },
        () =>
          client.mutation(
            cancelScheduledUpdateRef,
            {
              ...(subId ? { subscriptionId: subId } : {}),
              ...expectedEntityArg(expectedEntityId),
            },
            {
              optimisticUpdate: (store) => {
                const current = store.getQuery(billingUiModelRef, {});
                if (current) {
                  const m = current as ConnectedBillingModel;
                  store.setQuery(
                    billingUiModelRef,
                    {},
                    {
                      ...m,
                      scheduledSubscriptionUpdates: (
                        m.scheduledSubscriptionUpdates ?? []
                      ).filter((update) => update.subscriptionId !== subId),
                      activeSubscriptions: (m.activeSubscriptions ?? []).map((s) =>
                        s.id === subId ? { ...s, cancelAtPeriodEnd: false } : s,
                      ),
                    },
                  );
                }
              },
            },
          ),
      );
    } catch (error) {
      actionError = getConvexErrorMessage(
        error,
        resolvedI18n.labels.subscription.resumeFailed,
      );
    } finally {
      actionInFlight = false;
    }
  };

  const openCancelDialog = () => {
    if (!canCancel) return;
    dialogScope = { startedFor: entityId, expectedEntityId: displayedEntityId };
    cancelDialogOpen = true;
  };
</script>

<section class={unstyled ? className : `creem-base:space-y-4 ${className}`}>
  {#if actionError}
    <div
      class={unstyled
        ? ""
        : "creem-base:rounded-lg creem-base:border creem-base:border-red-300 creem-base:bg-red-50 creem-base:px-3 creem-base:py-2 creem-base:text-sm creem-base:text-red-700"}
    >
      {actionError}
    </div>
  {/if}

  {#if !model && billingModelQuery.error}
    <!-- React surfaces the same failure by throwing from useQuery. -->
    <div
      role="alert"
      class={unstyled
        ? ""
        : "creem-base:rounded-lg creem-base:border creem-base:border-red-300 creem-base:bg-red-50 creem-base:px-3 creem-base:py-2 creem-base:text-sm creem-base:text-red-700"}
    >
      {getConvexErrorMessage(
        billingModelQuery.error,
        resolvedI18n.labels.subscription.billingModelFailed ??
          "Billing could not be loaded",
      )}
    </div>
  {:else if !model}
    <p class={unstyled ? "" : "creem-base:text-sm creem-base:text-zinc-500"}>{resolvedI18n.labels.subscription.loadingBillingModel}</p>
  {:else}
    <!-- A purchase-only root offers no resume or undo, so no banner. -->
    {#if ownsActiveSubscription && snapshot && !namesEntity}
      <ScheduledChangeBanner
        cancelAtPeriodEnd={localCancelAtPeriodEnd}
        currentPeriodEnd={localCurrentPeriodEnd}
        scheduledUpdate={localScheduledUpdate}
        isLoading={isActionLoading}
        scheduledUpdateLabel={scheduledUpdateLabel}
        onUndoUpdate={cancelScheduledUpdateRef && canResume
          ? undoScheduledUpdate
          : undefined}
        onResume={resumeRef && canResume ? resumeSubscription : undefined}
        labels={resolvedI18n.labels}
        formatDate={resolvedI18n.formatDate}
      />
    {/if}

    {#if groupSelector === "auto" && groupItems.length > 1}
      <div class={unstyled ? "" : "creem-base:flex creem-base:justify-center"}>
        <SegmentGroup
          items={groupItems}
          value={activeGroupId}
          {unstyled}
          onValueChange={(value) => handleGroupChange(value)}
        />
      </div>
    {/if}

    <!--
      In composition mode PricingSection is skipped, and with it the cycle
      toggle it would have rendered. Render it here so intervalSelector="auto"
      means the same thing as groupSelector="auto" above — otherwise composing a
      layout silently loses the billing-cycle control. Set
      intervalSelector="external" to place it yourself.
    -->
    {#if children && intervalSelector === "auto"}
      <IntervalSelector
        cycles={availableCycles}
        value={effectiveCycle}
        {cycleBadges}
        onValueChange={(cycle) => contextValue.setCycle(cycle)}
        {unstyled}
        labels={resolvedI18n.labels}
      />
    {/if}

    {#if children}
      {@render children()}
    {:else if layout === "choice"}
      {#if intervalSelector === "auto" && availableCycles.length > 1}
        <IntervalSelector
          cycles={availableCycles}
          value={effectiveCycle}
          {cycleBadges}
          onValueChange={(cycle) => contextValue.setCycle(cycle)}
          {unstyled}
          labels={resolvedI18n.labels}
        />
      {/if}
      <PlanChoice
        plans={visiblePlans}
        selectedCycle={effectiveCycle}
        products={allProducts}
        {subscribedProductIds}
        {units}
        disableCheckout={!canCheckout}
        onCheckout={canCheckout ? handlePricingCheckout : undefined}
        {unstyled}
        labels={resolvedI18n.labels}
        formatCurrency={resolvedI18n.formatCurrency}
      />
    {:else}
      <PricingSection
        plans={visiblePlans}
        {activePlanId}
        selectedCycle={effectiveCycle}
        products={allProducts}
        subscriptionProductId={localSubscriptionProductId}
        subscriptionStatus={localSubscriptionState}
        subscriptionTrialEnd={matchedSubscription?.trialEnd ?? null}
        scheduledUpdate={localScheduledUpdate}
        scheduledEffectiveDate={formattedScheduledEffectiveDate}
        {units}
        showUnitPicker={showUnitPicker}
        {columns}
        subscribedUnits={localSubscribedUnits}
        isGroupSubscribed={ownsActiveSubscription}
        onCycleChange={(cycle) => {
          contextValue.setCycle(cycle);
        }}
        showCycleToggle={intervalSelector === "auto"}
        {cycleBadges}
        disableCheckout={!canCheckout}
        disableSwitch={!canChange}
        disableUnits={!canUpdateUnits}
        onCheckout={canCheckout ? handlePricingCheckout : undefined}
        onSwitchPlan={(updateRef || activateAppPlanRef) && canChange
          ? requestSwitchPlan
          : undefined}
        onUpdateUnits={updateRef && canUpdateSubscribedUnits
          ? handleUpdateUnits
          : undefined}
        onCancelSubscription={cancelRef &&
        canCancel &&
        ownsActiveSubscription &&
        !localCancelAtPeriodEnd
          ? openCancelDialog
          : undefined}
        labels={resolvedI18n.labels}
        formatCurrency={resolvedI18n.formatCurrency}
      />
    {/if}

    <Dialog.Root
      open={cancelDialogOpen}
      onOpenChange={(details: { open: boolean }) => {
        cancelDialogOpen = details.open;
      }}
    >
      <Portal>
        <Dialog.Backdrop class="dialog-backdrop" />
        <Dialog.Positioner class="dialog-positioner">
          <Dialog.Content class="dialog-content">
            <Dialog.CloseTrigger
              class="icon-button-ghost-sm absolute right-2 top-2"
              aria-label={resolvedI18n.labels.accessibility.closeDialog}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                class="h-4 w-4"
              >
                <path
                  d="M18 6L6 18M6 6L18 18"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </Dialog.CloseTrigger>
            <Dialog.Title class="dialog-title">
              {resolvedI18n.labels.subscription.dialogs.cancelTitle}
            </Dialog.Title>
            <Dialog.Description class="dialog-description">
              {cancelDescription}
            </Dialog.Description>
            <div class="dialog-actions">
              <button
                type="button"
                class="dialog-action-danger"
                onclick={() => confirmCancelSubscription()}
              >
                {resolvedI18n.labels.subscription.dialogs.confirmCancel}
              </button>
              <Dialog.CloseTrigger class="button-faded h-8 w-full">
                {resolvedI18n.labels.subscription.dialogs.keepSubscription}
              </Dialog.CloseTrigger>
            </div>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>

    <Dialog.Root
      open={updateDialogOpen}
      onOpenChange={(details: { open: boolean }) => {
        updateDialogOpen = details.open;
        if (!details.open) pendingUpdate = null;
      }}
    >
      <Portal>
        <Dialog.Backdrop class="dialog-backdrop" />
        <Dialog.Positioner class="dialog-positioner">
          <Dialog.Content class="dialog-content">
            <Dialog.CloseTrigger
              class="icon-button-ghost-sm absolute right-2 top-2"
              aria-label={resolvedI18n.labels.accessibility.closeDialog}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                class="h-4 w-4"
              >
                <path
                  d="M18 6L6 18M6 6L18 18"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </Dialog.CloseTrigger>
            <Dialog.Title class="dialog-title">
              {updateSummary?.title}
            </Dialog.Title>
            {#if updateSummary}
              <div class="my-3 flex flex-col gap-1 rounded-lg bg-surface-subtle px-3 py-2.5">
                <span class="label-m text-foreground-muted">
                  {updateSummary.currentLabel}
                </span>
                {#if updateSummary.currentCaption}
                  <span class="body-s text-foreground-placeholder">
                    {updateSummary.currentCaption}
                  </span>
                {/if}
                <span class="body-s text-foreground-placeholder">→</span>
                <span class="label-m text-foreground-default">
                  {updateSummary.newLabel}
                </span>
                {#if updateSummary.newCaption}
                  <span class="body-s text-foreground-placeholder">
                    {updateSummary.newCaption}
                  </span>
                {/if}
              </div>
              <Dialog.Description class="dialog-description">
                {updateSummary.description}
                {#if updateSummary.dateNote}
                  {` ${updateSummary.dateNote}`}
                {/if}
              </Dialog.Description>
            {/if}
            <div class="dialog-actions">
              <button
                type="button"
                class="button-filled h-8 w-full"
                onclick={() => confirmUpdate()}
              >
                {updateSummary?.confirmLabel ?? resolvedI18n.labels.common.confirm}
              </button>
              <Dialog.CloseTrigger class="button-faded h-8 w-full">
                {resolvedI18n.labels.common.cancel}
              </Dialog.CloseTrigger>
            </div>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  {/if}
</section>
