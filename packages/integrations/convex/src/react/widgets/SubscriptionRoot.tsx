import {
  useState,
  useCallback,
  useMemo,
  useEffect,
  useRef,
  useContext,
  type ComponentProps,
  type PropsWithChildren,
} from "react";
import { useQuery, useConvex } from "convex/react";
import { Dialog } from "@ark-ui/react/dialog";
import { Portal } from "@ark-ui/react/portal";

import { PricingSection } from "../primitives/PricingSection.js";
import { PlanChoice } from "../primitives/PlanChoice.js";
import { choiceCycles, choiceSells } from "../../core/planChoice.js";
import { expectedEntityArg } from "../../core/billingGate.js";
import {
  useBillingGate,
  useIsomorphicInsertionEffect,
} from "../billingGate.js";
import { SegmentGroup } from "../primitives/SegmentGroup.js";
import { IntervalSelector } from "../primitives/IntervalSelector.js";
import { ScheduledChangeBanner } from "../primitives/ScheduledChangeBanner.js";

import { SubscriptionContext } from "./subscriptionContext.js";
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
import { mergePlanCatalogs, normalizePlanCatalog } from "../../core/catalog.js";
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
import {
  requireCreemConvexApi,
  useCreemConvex,
} from "../CreemConvexProvider.js";
import type {
  BillingPermissions,
  CheckoutIntent,
  PlanChangeIntent,
  ConnectedBillingModel,
  SubscriptionGroupRegistration,
  SubscriptionPlanRegistration,
} from "./types.js";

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

const SubscriptionRootContent = ({
  catalog,
  plans: planIds,
  groups,
  defaultGroup,
  group,
  onGroupChange,
  groupSelector = "auto",
  defaultCycle,
  cycle,
  onCycleChange,
  intervalSelector = "auto",
  cycleBadges,
  permissions,
  className,
  class: classProp,
  entityId,
  successUrl,
  units,
  showUnitPicker = false,
  columns = "auto",
  updateBehavior,
  appPlanUpdateBehavior,
  unstyled = false,
  layout = "cards",
  onBeforeCheckout,
  onBeforePlanChange,
  onBeforePlanActivation,
  labels: labelOverrides,
  i18n,
  children,
}: PropsWithChildren<{
  catalog?: PlanCatalog;
  plans?: readonly string[];
  groups?: SubscriptionGroupRegistration[];
  defaultGroup?: string;
  group?: string;
  onGroupChange?: (group: string) => void;
  groupSelector?: "auto" | "hidden" | "external";
  defaultCycle?: RecurringCycle;
  cycle?: RecurringCycle;
  onCycleChange?: (cycle: RecurringCycle) => void;
  intervalSelector?: "auto" | "hidden" | "external";
  cycleBadges?: Partial<Record<SupportedRecurringCycle, string>>;
  permissions?: BillingPermissions;
  class?: string;
  className?: string;
  /**
   * Bill this entity instead of the caller's default one, for example an
   * organization the user administers without having switched to it. The
   * generated `uiModel` and `checkouts.create` pass it to your resolver, which
   * must authorize it (`ApiResolveRequest`). Only new checkouts are offered:
   * plan changes, cancellation and unit updates act on the caller's default
   * entity, so they are switched off while this is set.
   */
  entityId?: string;
  successUrl?: string;
  units?: number;
  showUnitPicker?: boolean;
  columns?: "auto" | 1 | 2 | 3 | 4;
  /** Paid subscription update behavior for paid-to-paid plan switches and unit changes. */
  updateBehavior?: UpdateBehaviorSetting;
  /** Cancellation behavior for paid-to-app-owned plan switches. */
  appPlanUpdateBehavior?: AppPlanUpdateBehaviorSetting;
  unstyled?: boolean;
  /**
   * Default layout without children: `"cards"`, a card and a button per plan,
   * or `"choice"`, the plans as one single choice with one checkout button
   * (`PlanChoice`), for a checkout that only buys. `"choice"` offers no plan
   * switch or cancellation.
   */
  layout?: "cards" | "choice";
  onBeforeCheckout?: (intent: CheckoutIntent) => Promise<boolean> | boolean;
  onBeforePlanChange?: (intent: PlanChangeIntent) => Promise<boolean> | boolean;
  onBeforePlanActivation?: (intent: {
    planId: string;
  }) => Promise<boolean> | boolean;
  labels?: BillingLabelOverrides;
  i18n?: BillingI18n;
}>) => {
  const provider = useCreemConvex();
  const resolvedApi = requireCreemConvexApi("Subscription.Root", provider);
  const resolvedDefaultCycle =
    defaultCycle ?? provider?.defaultCycle ?? "every-month";
  const resolvedPermissions = permissions ?? provider?.permissions;
  const resolvedOnBeforeCheckout =
    onBeforeCheckout ?? provider?.onBeforeCheckout;
  const resolvedOnBeforePlanChange =
    onBeforePlanChange ?? provider?.onBeforePlanChange;
  const resolvedOnBeforePlanActivation =
    onBeforePlanActivation ?? provider?.onBeforePlanActivation;
  const resolvedI18n = useMemo(() => {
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
  }, [provider?.i18n, i18n, labelOverrides]);

  const resolvedClassName = className ?? classProp ?? "";

  // A named entity gets checkouts only: the subscription mutations resolve
  // the caller's default entity and take no entity of their own.
  const namesEntity = entityId !== undefined;
  const canChange =
    !namesEntity && resolvedPermissions?.canChangeSubscription !== false;
  const canCancel =
    !namesEntity && resolvedPermissions?.canCancelSubscription !== false;
  const canResume =
    !namesEntity && resolvedPermissions?.canResumeSubscription !== false;

  const client = useConvex();

  const billingUiModelRef = resolvedApi.uiModel;
  const checkoutLinkRef = resolvedApi.checkouts.create;
  const updateRef = resolvedApi.subscriptions?.update;
  const cancelRef = resolvedApi.subscriptions?.cancel;
  const resumeRef = resolvedApi.subscriptions?.resume;
  const cancelScheduledUpdateRef =
    resolvedApi.subscriptions?.cancelScheduledUpdate;
  const activateAppPlanRef = resolvedApi.plans?.activate;

  const modelRaw = useQuery(
    billingUiModelRef,
    entityId !== undefined ? { entityId } : {},
  );
  const model = (modelRaw ?? null) as ConnectedBillingModel | null;

  // Merge server → provider → local, most specific last. The server publishes
  // its catalog on `model.catalog`; ignoring it leaves apps that configure
  // plans only on the backend with cards that have no price and a dead CTA.
  const resolvedCatalog = useMemo(
    () => mergePlanCatalogs(model?.catalog, provider?.catalog, catalog),
    [model?.catalog, provider?.catalog, catalog],
  );

  const [selectedCycle, setSelectedCycle] =
    useState<RecurringCycle>(resolvedDefaultCycle);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(
    defaultGroup ?? null,
  );
  const [isActionLoading, setIsActionLoading] = useState(false);
  // Guards the billing mutations against double submission. A ref, not state:
  // two clicks landing in the same React batch both read the same rendered
  // state, so only a synchronously-updated ref can reject the second one.
  const actionInFlightRef = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);
  const [pendingUpdate, setPendingUpdate] = useState<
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
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  // A dialog opened for one entity never confirms for another: the
  // subscription commands act on the caller's default entity, so a change of
  // `entityId` closes them (adjusted during render, as React recommends).
  const [dialogEntityId, setDialogEntityId] = useState(entityId);
  if (dialogEntityId !== entityId) {
    setDialogEntityId(entityId);
    setCancelDialogOpen(false);
    setUpdateDialogOpen(false);
    setPendingUpdate(null);
  }
  const [registeredPlans, setRegisteredPlans] = useState<
    SubscriptionPlanRegistration[]
  >([]);

  const registerPlan = useCallback((plan: SubscriptionPlanRegistration) => {
    setRegisteredPlans((prev) => {
      // Card order is derived from registration order, so a re-registration
      // must keep its original slot — otherwise re-rendering one
      // <Subscription.Item> makes its card jump to the end of the grid.
      const index = prev.findIndex((c) => c.planId === plan.planId);
      if (index === -1) return [...prev, plan];
      const next = [...prev];
      next[index] = plan;
      return next;
    });
    return () => {
      setRegisteredPlans((prev) =>
        prev.filter((c) => c.planId !== plan.planId),
      );
    };
  }, []);

  const allProducts = useMemo(
    () => model?.allProducts ?? [],
    [model?.allProducts],
  );

  const normalizedCatalog = useMemo(
    () => normalizePlanCatalog(resolvedCatalog),
    [resolvedCatalog],
  );

  const catalogRegistrations = useMemo(
    () => buildCatalogRegistrations({ groups, planIds }),
    [groups, planIds],
  );

  const plans = useMemo<UIPlanEntry[]>(
    () =>
      resolveUIPlans({
        registrations: [...catalogRegistrations, ...registeredPlans],
        catalog: normalizedCatalog,
        products: allProducts,
      }),
    [allProducts, catalogRegistrations, normalizedCatalog, registeredPlans],
  );

  const groupItems = useMemo(
    () => deriveGroupItems({ groups, plans }),
    [groups, plans],
  );

  const requestedGroupId = group ?? selectedGroupId ?? defaultGroup ?? null;
  const activeGroupId = resolveActiveGroupId({
    groupItems,
    requestedGroupId,
  });

  const groupedPlans = useMemo(
    () => filterPlansByGroup({ plans, groupItems, activeGroupId }),
    [activeGroupId, groupItems, plans],
  );

  // Product IDs owned by this root's plans, and the subscription that matches.
  const ownProductIds = useMemo(() => deriveOwnProductIds(plans), [plans]);

  const matchedSubscription = useMemo(
    () => resolveMatchedSubscription({ model, ownProductIds }),
    [model, ownProductIds],
  );

  const ownsActiveSubscription = matchedSubscription != null;
  const localSubscriptionProductId = matchedSubscription?.productId ?? null;
  const localCancelAtPeriodEnd =
    matchedSubscription?.cancelAtPeriodEnd ?? false;
  const localCurrentPeriodEnd = matchedSubscription?.currentPeriodEnd ?? null;
  const formattedCancelPeriodEnd = useMemo(() => {
    if (!localCurrentPeriodEnd) return undefined;
    const date = new Date(localCurrentPeriodEnd);
    if (Number.isNaN(date.getTime())) return undefined;
    return resolvedI18n.formatDate({ date });
  }, [localCurrentPeriodEnd, resolvedI18n]);
  const cancelDescription =
    resolvedI18n.labels.subscription.dialogs.cancelDescription({
      formattedDate: formattedCancelPeriodEnd,
    });
  const localSubscriptionState = matchedSubscription?.status ?? null;
  const localSubscribedUnits = matchedSubscription?.units ?? null;
  const localScheduledUpdate = useMemo(
    () =>
      (model?.scheduledSubscriptionUpdates ?? []).find(
        (update) => update.subscriptionId === matchedSubscription?.id,
      ) ?? null,
    [model?.scheduledSubscriptionUpdates, matchedSubscription?.id],
  );
  const formattedScheduledEffectiveDate = useMemo(() => {
    if (!localScheduledUpdate?.effectiveAt) return null;
    const date = new Date(localScheduledUpdate.effectiveAt);
    if (Number.isNaN(date.getTime())) return null;
    return resolvedI18n.formatDate({ date });
  }, [localScheduledUpdate, resolvedI18n]);

  const snapshot = model?.snapshot ?? null;

  const canCheckout =
    !model?.user && resolvedOnBeforeCheckout != null
      ? true
      : resolvedPermissions?.canCheckout !== false;

  const canUpdateUnits =
    !model?.user && resolvedOnBeforeCheckout != null
      ? true
      : resolvedPermissions?.canUpdateUnits !== false;
  // Updating a subscription's units is a subscription mutation, so a named
  // entity doesn't get it; choosing units for a new checkout stays.
  const canUpdateSubscribedUnits = !namesEntity && canUpdateUnits;
  // The switch permission from each commit on, for a handler that awaited a
  // guard: what it captured when clicked may be stale.
  const canChangeRef = useRef(canChange);
  useIsomorphicInsertionEffect(() => {
    canChangeRef.current = canChange;
  });
  // Every billing mutation and checkout of this root, and of a `Product.Root`
  // inside it, goes through this gate: a call goes out only while the root
  // still bills the entity it was started for (see `createBillingGate`).
  const billingGate = useBillingGate(entityId);
  // The entity the root shows, sent as `expectedEntityId` so the server
  // refuses a call that would bill another one (see `expectedEntityArgs`).
  const displayedEntityId = model?.snapshot?.entityId;
  // The scope a dialog was opened in, which its confirmation is sent for.
  const dialogScopeRef = useRef<{
    startedFor?: string;
    expectedEntityId?: string;
  }>({});

  const activePlanId = useMemo(
    () =>
      resolveActivePlanId({
        model,
        plans,
        subscriptionProductId: localSubscriptionProductId,
      }),
    [localSubscriptionProductId, model, plans],
  );

  const activeOrScheduledPlanIds = useMemo(
    () =>
      resolveActiveOrScheduledPlanIds({
        model,
        plans,
        subscriptionProductId: localSubscriptionProductId,
      }),
    [localSubscriptionProductId, model, plans],
  );

  const visiblePlans = useMemo(
    () =>
      filterVisiblePlans({
        groupedPlans,
        allPlans: plans,
        model,
        activePlanId,
        activeOrScheduledPlanIds,
      }),
    [activeOrScheduledPlanIds, activePlanId, groupedPlans, model, plans],
  );

  // Cycles come from the plans that actually render, so a plan hidden by
  // eligibility never contributes an interval to the selector.
  // The single choice sells only mapped products, so its cycles (`custom`
  // included) come from those, and it never opens on an empty cycle.
  // Every active subscription's product, so the choice never sells a second
  // subscribed tier again.
  const subscribedProductIds = useMemo(
    () =>
      (model?.activeSubscriptions ?? []).map(
        (subscription) => subscription.productId,
      ),
    [model?.activeSubscriptions],
  );
  const showsChoice = layout === "choice" && !children;
  const availableCycles = useMemo(
    () =>
      showsChoice
        ? choiceCycles(visiblePlans, subscribedProductIds)
        : deriveAvailableCycles(visiblePlans),
    [showsChoice, subscribedProductIds, visiblePlans],
  );
  const effectiveCycle = useMemo(
    () =>
      resolveEffectiveCycle({
        availableCycles,
        requestedCycle: cycle ?? selectedCycle,
      }),
    [availableCycles, cycle, selectedCycle],
  );

  const handleCycleChange = useCallback(
    (next: RecurringCycle) => {
      const nextEffectiveCycle =
        availableCycles.length === 0 || availableCycles.includes(next)
          ? next
          : (availableCycles[0] ?? next);
      setSelectedCycle(nextEffectiveCycle);
      onCycleChange?.(nextEffectiveCycle);
    },
    [availableCycles, onCycleChange],
  );

  const getCyclesForGroup = useCallback(
    (groupId: string | null) =>
      cyclesForGroup({
        plans,
        groupItems,
        groupId,
        model,
        activePlanId,
        activeOrScheduledPlanIds,
        ...(showsChoice
          ? {
              cyclesOf: (groupPlans: readonly UIPlanEntry[]) =>
                choiceCycles(groupPlans, subscribedProductIds),
            }
          : {}),
      }),
    [
      activeOrScheduledPlanIds,
      activePlanId,
      groupItems,
      model,
      plans,
      showsChoice,
      subscribedProductIds,
    ],
  );

  const clampCycleForGroup = useCallback(
    (groupId: string | null) => {
      const targetCycles = getCyclesForGroup(groupId);
      const requestedCycle = cycle ?? selectedCycle;
      if (targetCycles.length === 0 || targetCycles.includes(requestedCycle)) {
        return;
      }
      const nextCycle = targetCycles[0];
      if (!nextCycle) return;
      if (cycle == null) {
        setSelectedCycle(nextCycle);
      }
      onCycleChange?.(nextCycle);
    },
    [cycle, getCyclesForGroup, onCycleChange, selectedCycle],
  );

  const handleGroupChange = useCallback(
    (next: string) => {
      clampCycleForGroup(next);
      setSelectedGroupId(next);
      onGroupChange?.(next);
    },
    [clampCycleForGroup, onGroupChange],
  );

  const getProductPrice = useCallback(
    (productId?: string | null) =>
      productId
        ? (allProducts.find((product) => product.id === productId)?.price ??
          null)
        : null,
    [allProducts],
  );

  const getPlanForProduct = useCallback(
    (productId?: string | null) =>
      productId
        ? (plans.find((plan) =>
            Object.values(plan.creemProductIds ?? {}).includes(productId),
          ) ?? null)
        : null,
    [plans],
  );

  const resolveUpdateBehavior = useCallback(
    (
      update:
        | {
            kind: "plan-switch";
            plan: UIPlanEntry;
            productId?: string;
            appPlanId?: string;
            units?: number;
          }
        | { kind: "unit-update"; units: number },
    ): ResolvedUpdateBehavior => {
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
    },
    [
      activePlanId,
      getPlanForProduct,
      getProductPrice,
      appPlanUpdateBehavior,
      localSubscribedUnits,
      localSubscriptionProductId,
      updateBehavior,
    ],
  );

  const startCheckout = useCallback(
    async (
      productId: string,
      checkoutUnits?: number,
      savedExpectedEntityId?: string,
      // A resumed saved intent: used once the checkout is sent or the guard
      // declines it, and left for the next root otherwise.
      resumed?: PendingCheckoutClaim,
    ) => {
      if (actionInFlightRef.current) {
        resumed?.release();
        return;
      }
      // The entity is fixed when the person chooses, so a guard that awaits
      // (sign-in, terms) can't move the checkout to another one. A resumed
      // intent keeps the entity shown when it was saved.
      const checkoutEntityId = entityId;
      const checkoutExpectedEntityId =
        savedExpectedEntityId ?? displayedEntityId;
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
          setActionError(
            getConvexErrorMessage(
              error,
              resolvedI18n.labels.subscription.checkoutFailed,
            ),
          );
          return;
        }
        if (!proceed) {
          resumed?.settle();
          return;
        }
      }
      if (actionInFlightRef.current) {
        resumed?.release();
        return;
      }
      actionInFlightRef.current = true;
      setIsActionLoading(true);
      setActionError(null);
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
        // Refused before it was sent (the root is gone, or bills another
        // entity now): the intent stays saved. No-op once it was sent.
        resumed?.release();
        setActionError(
          getConvexErrorMessage(
            error,
            resolvedI18n.labels.subscription.checkoutFailed,
          ),
        );
      } finally {
        actionInFlightRef.current = false;
        setIsActionLoading(false);
      }
    },
    [
      displayedEntityId,
      billingGate,
      client,
      checkoutLinkRef,
      entityId,
      successUrl,
      resolvedOnBeforeCheckout,
      resolvedI18n.labels.subscription.checkoutFailed,
    ],
  );

  // Pending checkout resume after auth.
  // Reads without consuming and clears only once the checkout is actually
  // started: under StrictMode the effect runs twice, and a consuming read on the
  // first run would throw the intent away before anything could resume it.
  const pendingCheckoutHandled = useRef(false);
  // The saved intent this root is resuming, released when it unmounts so the
  // next root can resume it.
  const resumeClaim = useRef<PendingCheckoutClaim | null>(null);
  useEffect(
    () => () => {
      resumeClaim.current?.release();
    },
    [],
  );
  useEffect(() => {
    if (!model?.user || pendingCheckoutHandled.current) return;
    const pending = pendingCheckout.peek();
    // An intent saved for another entity is left for the root that bills it.
    if (!pending || !isCheckoutIntentFor(pending, entityId)) return;
    // Another root on the page is resuming it already.
    const claim = claimPendingCheckout(pending);
    if (!claim) return;
    pendingCheckoutHandled.current = true;
    const active = model.activeSubscriptions ?? [];
    // With the cards, a subscriber's checkout would be a plan switch, so the
    // intent is dropped; the choice only buys, so it resumes when the choice
    // would sell that product now (no active subscription to its tier).
    if (
      showsChoice
        ? !choiceSells(visiblePlans, pending.productId, subscribedProductIds)
        : active.length > 0
    ) {
      claim.settle();
      return;
    }
    resumeClaim.current = claim;
    // Deferred so the effect body does not update state synchronously, and
    // deliberately NOT cancelled on cleanup: StrictMode's simulated unmount
    // would cancel the resume, and the ref guard above already prevents a
    // duplicate.
    setTimeout(() => {
      void startCheckout(
        pending.productId,
        pending.units,
        pending.expectedEntityId,
        claim,
      );
    }, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model?.user]);

  const handlePricingCheckout = useCallback(
    async (payload: {
      plan: UIPlanEntry;
      productId: string;
      units?: number;
    }) => {
      await startCheckout(payload.productId, payload.units);
    },
    [startCheckout],
  );

  const activateAppPlan = useCallback(
    async (
      appPlanId: string,
      startedFor: string | undefined,
      expectedEntityId: string | undefined,
    ) => {
      if (!canChangeRef.current) return;
      setActionError(null);
      try {
        if (!activateAppPlanRef) return;
        await billingGate.send({ startedFor, bills: undefined }, () =>
          client.mutation(activateAppPlanRef, {
            planId: appPlanId,
            ...expectedEntityArg(expectedEntityId),
          }),
        );
      } catch (cause) {
        setActionError(
          getConvexErrorMessage(
            cause,
            resolvedI18n.labels.subscription.switchFailed,
          ),
        );
      }
    },
    [
      activateAppPlanRef,
      billingGate,
      client,
      resolvedI18n.labels.subscription.switchFailed,
    ],
  );

  const requestSwitchPlan = useCallback(
    async (payload: {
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
      // The guards await: the permission may be gone once they resolve. The
      // gate refuses the call itself if the scope changed meanwhile.
      if (!canChangeRef.current) return;
      if (appPlanId && !matchedSubscription?.id && activateAppPlanRef) {
        await activateAppPlan(
          appPlanId,
          requestedEntityId,
          requestedExpectedEntityId,
        );
        return;
      }
      dialogScopeRef.current = {
        startedFor: requestedEntityId,
        expectedEntityId: requestedExpectedEntityId,
      };
      setPendingUpdate({ kind: "plan-switch", ...payload });
      setUpdateDialogOpen(true);
    },
    [
      displayedEntityId,
      activateAppPlan,
      activateAppPlanRef,
      activePlanId,
      canChange,
      entityId,
      matchedSubscription?.id,
      resolvedOnBeforePlanChange,
      resolvedOnBeforePlanActivation,
    ],
  );

  const confirmUpdate = useCallback(async () => {
    if (!pendingUpdate) return;
    // Rechecked here: the root may have been switched to a named entity, or
    // lost the permission, while the dialog was open.
    if (
      pendingUpdate.kind === "unit-update"
        ? !canUpdateSubscribedUnits
        : !canChange
    ) {
      setUpdateDialogOpen(false);
      setPendingUpdate(null);
      return;
    }
    if (actionInFlightRef.current) return;
    const update = pendingUpdate;
    const selectedUpdateBehavior = resolveUpdateBehavior(update);
    const subId = matchedSubscription?.id;
    setUpdateDialogOpen(false);
    setPendingUpdate(null);
    setActionError(null);
    // Claimed immediately before the try so a throw above cannot strand the
    // flag and deadlock every later billing action. No await separates this
    // from the guard above, so no second click can interleave.
    actionInFlightRef.current = true;
    try {
      if (
        update.kind === "plan-switch" &&
        update.appPlanId &&
        !subId &&
        activateAppPlanRef
      ) {
        await activateAppPlan(
          update.appPlanId,
          dialogScopeRef.current.startedFor,
          dialogScopeRef.current.expectedEntityId,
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
      const dialogScope = dialogScopeRef.current;
      await billingGate.send(
        { startedFor: dialogScope.startedFor, bills: undefined },
        () =>
          client.mutation(
            updateRef,
            { ...command, ...expectedEntityArg(dialogScope.expectedEntityId) },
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
            },
          ),
      );
    } catch (error) {
      setActionError(
        getConvexErrorMessage(
          error,
          update.kind === "plan-switch"
            ? resolvedI18n.labels.subscription.switchFailed
            : resolvedI18n.labels.subscription.unitUpdateFailed,
        ),
      );
    } finally {
      actionInFlightRef.current = false;
    }
  }, [
    updateRef,
    activateAppPlanRef,
    activateAppPlan,
    billingGate,
    canChange,
    canUpdateSubscribedUnits,
    pendingUpdate,
    matchedSubscription,
    client,
    billingUiModelRef,
    resolveUpdateBehavior,
    resolvedI18n.labels.subscription.switchFailed,
    resolvedI18n.labels.subscription.unitUpdateFailed,
  ]);

  const handleUpdateUnits = useCallback(
    (payload: { units: number }) => {
      if (!canUpdateSubscribedUnits) return;
      dialogScopeRef.current = {
        startedFor: entityId,
        expectedEntityId: displayedEntityId,
      };
      setPendingUpdate({ kind: "unit-update", units: payload.units });
      setUpdateDialogOpen(true);
    },
    [displayedEntityId, canUpdateSubscribedUnits, entityId],
  );

  const updateSummary = useMemo(() => {
    if (!pendingUpdate) return null;
    const selectedUpdateBehavior = resolveUpdateBehavior(pendingUpdate);

    if (pendingUpdate.kind === "plan-switch") {
      const currentPlan = plans.find((p) => {
        const pids = p.creemProductIds ? Object.values(p.creemProductIds) : [];
        return (
          localSubscriptionProductId != null &&
          pids.includes(localSubscriptionProductId)
        );
      });
      const currentTitle =
        currentPlan?.title ?? resolvedI18n.labels.subscription.currentPlan;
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
        currentLabel: currentPrice
          ? `${currentTitle} \u00b7 ${currentPrice}`
          : currentTitle,
        newLabel: newPrice
          ? `${pendingUpdate.plan.title ?? resolvedI18n.labels.subscription.newPlan} \u00b7 ${newPrice}`
          : (pendingUpdate.plan.title ??
            resolvedI18n.labels.subscription.newPlan),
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
      currentLabel:
        currentPrice ??
        resolvedI18n.labels.subscription.unitCount(currentUnits),
      newLabel:
        newPrice ??
        resolvedI18n.labels.subscription.unitCount(pendingUpdate.units),
      currentPrice:
        unitPriceAmount != null ? unitPriceAmount * currentUnits : null,
      newPrice:
        unitPriceAmount != null ? unitPriceAmount * pendingUpdate.units : null,
      currentPeriodEnd: matchedSubscription?.currentPeriodEnd,
      isTrialing: matchedSubscription?.status === "trialing",
      trialEnd: matchedSubscription?.trialEnd,
      labels: resolvedI18n.labels,
      formatDate: resolvedI18n.formatDate,
    });
  }, [
    pendingUpdate,
    plans,
    localSubscriptionProductId,
    allProducts,
    localSubscribedUnits,
    units,
    getProductPrice,
    resolveUpdateBehavior,
    matchedSubscription,
    resolvedI18n,
  ]);

  const scheduledUpdateLabel = useMemo(() => {
    if (!localScheduledUpdate) return null;
    if (localScheduledUpdate.targetProductId) {
      const targetPlan = getPlanForProduct(
        localScheduledUpdate.targetProductId,
      );
      const price = formatPriceWithInterval(
        localScheduledUpdate.targetProductId,
        allProducts,
        resolvedI18n.labels,
        resolvedI18n.formatCurrency,
      );
      const title =
        targetPlan?.title ?? resolvedI18n.labels.subscription.newPlan;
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
  }, [
    allProducts,
    getPlanForProduct,
    localScheduledUpdate,
    plans,
    resolvedI18n,
  ]);

  const confirmCancelSubscription = useCallback(async () => {
    // Rechecked here: see `confirmUpdate`.
    if (!cancelRef || !canCancel) {
      setCancelDialogOpen(false);
      return;
    }
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    const subId = matchedSubscription?.id;
    setCancelDialogOpen(false);
    setActionError(null);
    try {
      const dialogScope = dialogScopeRef.current;
      await billingGate.send(
        { startedFor: dialogScope.startedFor, bills: undefined },
        () =>
          client.mutation(
            cancelRef,
            {
              ...(subId ? { subscriptionId: subId } : {}),
              ...expectedEntityArg(dialogScope.expectedEntityId),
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
                      activeSubscriptions: (m.activeSubscriptions ?? []).map(
                        (s) =>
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
      setActionError(
        getConvexErrorMessage(
          error,
          resolvedI18n.labels.subscription.cancelFailed,
        ),
      );
    } finally {
      actionInFlightRef.current = false;
    }
  }, [
    billingGate,
    cancelRef,
    canCancel,
    matchedSubscription,
    client,
    billingUiModelRef,
    ownProductIds,
    resolvedI18n.labels.subscription.cancelFailed,
  ]);

  const resumeSubscription = useCallback(async () => {
    if (!resumeRef || !canResume) return;
    if (actionInFlightRef.current) return;
    const subId = matchedSubscription?.id;
    setActionError(null);
    actionInFlightRef.current = true;
    try {
      await billingGate.send({ startedFor: entityId, bills: undefined }, () =>
        client.mutation(
          resumeRef,
          {
            ...(subId ? { subscriptionId: subId } : {}),
            ...expectedEntityArg(displayedEntityId),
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
                    activeSubscriptions: (m.activeSubscriptions ?? []).map(
                      (s) =>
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
      setActionError(
        getConvexErrorMessage(
          error,
          resolvedI18n.labels.subscription.resumeFailed,
        ),
      );
    } finally {
      actionInFlightRef.current = false;
    }
  }, [
    displayedEntityId,
    billingGate,
    entityId,
    resumeRef,
    canResume,
    matchedSubscription,
    client,
    billingUiModelRef,
    ownProductIds,
    resolvedI18n.labels.subscription.resumeFailed,
  ]);

  const undoScheduledUpdate = useCallback(async () => {
    if (!cancelScheduledUpdateRef || !canResume) return;
    if (actionInFlightRef.current) return;
    const subId = matchedSubscription?.id;
    setActionError(null);
    actionInFlightRef.current = true;
    try {
      await billingGate.send({ startedFor: entityId, bills: undefined }, () =>
        client.mutation(
          cancelScheduledUpdateRef,
          {
            ...(subId ? { subscriptionId: subId } : {}),
            ...expectedEntityArg(displayedEntityId),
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
                    activeSubscriptions: (m.activeSubscriptions ?? []).map(
                      (s) =>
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
      setActionError(
        getConvexErrorMessage(
          error,
          resolvedI18n.labels.subscription.resumeFailed,
        ),
      );
    } finally {
      actionInFlightRef.current = false;
    }
  }, [
    displayedEntityId,
    billingGate,
    billingUiModelRef,
    cancelScheduledUpdateRef,
    canResume,
    client,
    entityId,
    matchedSubscription,
    resolvedI18n.labels.subscription.resumeFailed,
  ]);

  const openCancelDialog = useCallback(() => {
    if (!canCancel) return;
    dialogScopeRef.current = {
      startedFor: entityId,
      expectedEntityId: displayedEntityId,
    };
    setCancelDialogOpen(true);
  }, [displayedEntityId, canCancel, entityId]);

  const contextValue = useMemo(
    () => ({
      billingGate,
      purchaseOnly: namesEntity,
      registerPlan,
      getPlan: (planId: string) =>
        plans.find((candidate) => candidate.planId === planId),
      isPlanVisible: (planId: string) =>
        visiblePlans.some((candidate) => candidate.planId === planId),
      selectedCycle: effectiveCycle,
      activePlanId,
      products: allProducts,
      subscriptionProductId: localSubscriptionProductId,
      subscriptionStatus: localSubscriptionState,
      subscriptionTrialEnd: matchedSubscription?.trialEnd ?? null,
      scheduledUpdate: localScheduledUpdate,
      scheduledEffectiveDate: formattedScheduledEffectiveDate,
      subscribedUnits: localSubscribedUnits,
      units,
      showUnitPicker,
      reserveTrialCaption: visiblePlans.some(
        (candidate) => (candidate.trialDays ?? 0) > 0,
      ),
      isGroupSubscribed: ownsActiveSubscription,
      disableCheckout: !canCheckout,
      disableSwitch: !canChange,
      disableUnits: !canUpdateUnits,
      unstyled,
      columns,
      labels: resolvedI18n.labels,
      cycleBadges,
      formatCurrency: resolvedI18n.formatCurrency,
      formatDate: resolvedI18n.formatDate,
      checkout: handlePricingCheckout,
      switchPlan:
        (updateRef || activateAppPlanRef) && canChange
          ? requestSwitchPlan
          : undefined,
      updateUnits:
        updateRef && canUpdateSubscribedUnits ? handleUpdateUnits : undefined,
      cancelSubscription:
        cancelRef &&
        canCancel &&
        ownsActiveSubscription &&
        !localCancelAtPeriodEnd
          ? openCancelDialog
          : undefined,
      groupItems,
      activeGroupId,
      setGroup: handleGroupChange,
      availableCycles,
      setCycle: handleCycleChange,
    }),
    [
      billingGate,
      namesEntity,
      registerPlan,
      plans,
      visiblePlans,
      effectiveCycle,
      activePlanId,
      allProducts,
      localSubscriptionProductId,
      localSubscriptionState,
      localScheduledUpdate,
      formattedScheduledEffectiveDate,
      matchedSubscription,
      localSubscribedUnits,
      units,
      showUnitPicker,
      ownsActiveSubscription,
      canCheckout,
      canChange,
      canUpdateUnits,
      canUpdateSubscribedUnits,
      unstyled,
      columns,
      resolvedI18n,
      cycleBadges,
      handlePricingCheckout,
      updateRef,
      activateAppPlanRef,
      requestSwitchPlan,
      handleUpdateUnits,
      cancelRef,
      canCancel,
      localCancelAtPeriodEnd,
      openCancelDialog,
      groupItems,
      activeGroupId,
      handleGroupChange,
      availableCycles,
      handleCycleChange,
    ],
  );

  return (
    <SubscriptionContext.Provider value={contextValue}>
      <section
        className={
          unstyled
            ? resolvedClassName
            : `creem-base:space-y-4 ${resolvedClassName}`
        }
      >
        {actionError && (
          <div
            className={
              unstyled
                ? ""
                : "creem-base:rounded-lg creem-base:border creem-base:border-red-300 creem-base:bg-red-50 creem-base:px-3 creem-base:py-2 creem-base:text-sm creem-base:text-red-700"
            }
          >
            {actionError}
          </div>
        )}

        {!model ? (
          <p
            className={
              unstyled ? "" : "creem-base:text-sm creem-base:text-zinc-500"
            }
          >
            {resolvedI18n.labels.subscription.loadingBillingModel}
          </p>
        ) : (
          <>
            {/* A purchase-only root offers no resume or undo, so no banner. */}
            {ownsActiveSubscription && snapshot && !namesEntity && (
              <ScheduledChangeBanner
                cancelAtPeriodEnd={localCancelAtPeriodEnd}
                currentPeriodEnd={localCurrentPeriodEnd}
                scheduledUpdate={localScheduledUpdate}
                isLoading={isActionLoading}
                scheduledUpdateLabel={scheduledUpdateLabel}
                onUndoUpdate={
                  cancelScheduledUpdateRef && canResume
                    ? undoScheduledUpdate
                    : undefined
                }
                onResume={
                  resumeRef && canResume ? resumeSubscription : undefined
                }
                labels={resolvedI18n.labels}
                formatDate={resolvedI18n.formatDate}
              />
            )}

            {groupSelector === "auto" && groupItems.length > 1 && (
              <div
                className={
                  unstyled ? "" : "creem-base:flex creem-base:justify-center"
                }
              >
                <SegmentGroup
                  items={groupItems}
                  value={activeGroupId}
                  unstyled={unstyled}
                  onValueChange={handleGroupChange}
                />
              </div>
            )}

            {/*
              In composition mode `PricingSection` is skipped, and with it the
              cycle toggle it would have rendered. Render it here so
              `intervalSelector="auto"` means the same thing as
              `groupSelector="auto"` above — otherwise composing a layout
              silently loses the billing-cycle control. Set
              `intervalSelector="external"` to place it yourself.
            */}
            {children && intervalSelector === "auto" && (
              <IntervalSelector
                cycles={availableCycles}
                value={effectiveCycle}
                cycleBadges={cycleBadges}
                onValueChange={handleCycleChange}
                unstyled={unstyled}
                labels={resolvedI18n.labels}
              />
            )}

            {children ? (
              children
            ) : layout === "choice" ? (
              <>
                {intervalSelector === "auto" && availableCycles.length > 1 && (
                  <IntervalSelector
                    cycles={availableCycles}
                    value={effectiveCycle}
                    cycleBadges={cycleBadges}
                    onValueChange={handleCycleChange}
                    unstyled={unstyled}
                    labels={resolvedI18n.labels}
                  />
                )}
                <PlanChoice
                  plans={visiblePlans}
                  selectedCycle={effectiveCycle}
                  products={allProducts}
                  subscribedProductIds={subscribedProductIds}
                  disableCheckout={!canCheckout}
                  units={units}
                  onCheckout={canCheckout ? handlePricingCheckout : undefined}
                  unstyled={unstyled}
                  labels={resolvedI18n.labels}
                  formatCurrency={resolvedI18n.formatCurrency}
                />
              </>
            ) : (
              <PricingSection
                plans={visiblePlans}
                activePlanId={activePlanId}
                selectedCycle={effectiveCycle}
                products={allProducts}
                subscriptionProductId={localSubscriptionProductId}
                subscriptionStatus={localSubscriptionState}
                subscriptionTrialEnd={matchedSubscription?.trialEnd ?? null}
                scheduledUpdate={localScheduledUpdate}
                scheduledEffectiveDate={formattedScheduledEffectiveDate}
                units={units}
                showUnitPicker={showUnitPicker}
                showCycleToggle={intervalSelector === "auto"}
                cycleBadges={cycleBadges}
                columns={columns}
                subscribedUnits={localSubscribedUnits}
                isGroupSubscribed={ownsActiveSubscription}
                onCycleChange={
                  intervalSelector === "external"
                    ? undefined
                    : handleCycleChange
                }
                disableCheckout={!canCheckout}
                disableSwitch={!canChange}
                disableUnits={!canUpdateUnits}
                onCheckout={canCheckout ? handlePricingCheckout : undefined}
                onSwitchPlan={
                  (updateRef || activateAppPlanRef) && canChange
                    ? requestSwitchPlan
                    : undefined
                }
                onUpdateUnits={
                  updateRef && canUpdateSubscribedUnits
                    ? handleUpdateUnits
                    : undefined
                }
                onCancelSubscription={
                  cancelRef &&
                  canCancel &&
                  ownsActiveSubscription &&
                  !localCancelAtPeriodEnd
                    ? openCancelDialog
                    : undefined
                }
                labels={resolvedI18n.labels}
                formatCurrency={resolvedI18n.formatCurrency}
              />
            )}

            {/* Cancel Dialog */}
            <Dialog.Root
              open={cancelDialogOpen}
              onOpenChange={(details: { open: boolean }) =>
                setCancelDialogOpen(details.open)
              }
            >
              <Portal>
                <Dialog.Backdrop className="dialog-backdrop" />
                <Dialog.Positioner className="dialog-positioner">
                  <Dialog.Content className="dialog-content">
                    <Dialog.CloseTrigger
                      className="icon-button-ghost-sm absolute right-2 top-2"
                      aria-label={resolvedI18n.labels.accessibility.closeDialog}
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="none"
                        className="h-4 w-4"
                      >
                        <path
                          d="M18 6L6 18M6 6L18 18"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </Dialog.CloseTrigger>
                    <Dialog.Title className="dialog-title">
                      {resolvedI18n.labels.subscription.dialogs.cancelTitle}
                    </Dialog.Title>
                    <Dialog.Description className="dialog-description">
                      {cancelDescription}
                    </Dialog.Description>
                    <div className="dialog-actions">
                      <button
                        type="button"
                        className="dialog-action-danger"
                        onClick={confirmCancelSubscription}
                      >
                        {resolvedI18n.labels.subscription.dialogs.confirmCancel}
                      </button>
                      <Dialog.CloseTrigger className="button-faded h-8 w-full">
                        {
                          resolvedI18n.labels.subscription.dialogs
                            .keepSubscription
                        }
                      </Dialog.CloseTrigger>
                    </div>
                  </Dialog.Content>
                </Dialog.Positioner>
              </Portal>
            </Dialog.Root>

            {/* Update Confirmation Dialog */}
            <Dialog.Root
              open={updateDialogOpen}
              onOpenChange={(details: { open: boolean }) => {
                setUpdateDialogOpen(details.open);
                if (!details.open) setPendingUpdate(null);
              }}
            >
              <Portal>
                <Dialog.Backdrop className="dialog-backdrop" />
                <Dialog.Positioner className="dialog-positioner">
                  <Dialog.Content className="dialog-content">
                    <Dialog.CloseTrigger
                      className="icon-button-ghost-sm absolute right-2 top-2"
                      aria-label={resolvedI18n.labels.accessibility.closeDialog}
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="none"
                        className="h-4 w-4"
                      >
                        <path
                          d="M18 6L6 18M6 6L18 18"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </Dialog.CloseTrigger>
                    <Dialog.Title className="dialog-title">
                      {updateSummary?.title}
                    </Dialog.Title>
                    {updateSummary && (
                      <>
                        <div className="my-3 flex flex-col gap-1 rounded-lg bg-surface-subtle px-3 py-2.5">
                          <span className="label-m text-foreground-muted">
                            {updateSummary.currentLabel}
                          </span>
                          {updateSummary.currentCaption && (
                            <span className="body-s text-foreground-placeholder">
                              {updateSummary.currentCaption}
                            </span>
                          )}
                          <span className="body-s text-foreground-placeholder">
                            {"\u2192"}
                          </span>
                          <span className="label-m text-foreground-default">
                            {updateSummary.newLabel}
                          </span>
                          {updateSummary.newCaption && (
                            <span className="body-s text-foreground-placeholder">
                              {updateSummary.newCaption}
                            </span>
                          )}
                        </div>
                        <Dialog.Description className="dialog-description">
                          {updateSummary.description}
                          {updateSummary.dateNote && (
                            <> {updateSummary.dateNote}</>
                          )}
                        </Dialog.Description>
                      </>
                    )}
                    <div className="dialog-actions">
                      <button
                        type="button"
                        className="button-filled h-8 w-full"
                        onClick={confirmUpdate}
                      >
                        {updateSummary?.confirmLabel ??
                          resolvedI18n.labels.common.confirm}
                      </button>
                      <Dialog.CloseTrigger className="button-faded h-8 w-full">
                        {resolvedI18n.labels.common.cancel}
                      </Dialog.CloseTrigger>
                    </div>
                  </Dialog.Content>
                </Dialog.Positioner>
              </Portal>
            </Dialog.Root>
          </>
        )}
      </section>
    </SubscriptionContext.Provider>
  );
};

const warnedNestedRoot = { done: false };

/**
 * Inside a root that names an entity, a `Subscription.Root` without one would
 * load and act on the default entity: like the other billing widgets, it
 * renders nothing there. A root that names an entity is its own scope.
 */
export const SubscriptionRoot = (
  props: ComponentProps<typeof SubscriptionRootContent>,
) => {
  const outer = useContext(SubscriptionContext);
  const hidden = outer?.purchaseOnly === true && props.entityId === undefined;
  useEffect(() => {
    if (!hidden || warnedNestedRoot.done) return;
    warnedNestedRoot.done = true;
    console.warn(
      "[creem] <Subscription.Root> without entityId renders nothing inside a <Subscription.Root entityId>, which only starts checkouts for that entity.",
    );
  }, [hidden]);
  return hidden ? null : <SubscriptionRootContent {...props} />;
};
