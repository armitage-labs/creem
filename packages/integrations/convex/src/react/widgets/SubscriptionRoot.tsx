import {
  useState,
  useCallback,
  useMemo,
  useEffect,
  useReducer,
  useRef,
  useContext,
  type ComponentProps,
  type PropsWithChildren,
  type ReactNode,
} from "react";
import { useQuery, useConvex } from "convex/react";
import { Dialog } from "@ark-ui/react/dialog";
import { Portal } from "@ark-ui/react/portal";

import { PricingSection } from "../primitives/PricingSection.js";
import {
  actionErrorClasses,
  confirmDialogClasses,
  partClass,
  type PlanCardPartClasses,
} from "../../core/planCardClasses.js";

// One object for every root without classNames, so the context stays stable.
const EMPTY_CLASSES: PlanCardPartClasses = {};
import {
  pricingSectionLayout,
  reservesTrialCaption,
} from "../../core/gridColumns.js";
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
  billingFailure,
  getBillingErrorMessage,
  type BillingFailure,
} from "../../core/convexError.js";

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
  resolveFollowedCycle,
  resolveMatchedSubscription,
  resolveSavedCheckout,
  resolveStartingCycle,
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
  classNames,
  onBeforeCheckout,
  onBeforePlanChange,
  onBeforePlanActivation,
  labels: labelOverrides,
  i18n,
  renderItem,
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
  /**
   * Render every part (the cards and their parts, the grid, the group and
   * interval selectors) with only the classes you pass.
   */
  unstyled?: boolean;
  /**
   * Classes for the parts of every card, keyed by part, such as
   * `{ price: { suffix: "…" }, badge: "…" }`. They land after the defaults,
   * and a part's own className replaces its entry. Change a few classes here;
   * compose the cards to change their structure.
   */
  classNames?: PlanCardPartClasses;
  /**
   * The parts of each default card (`Subscription.Item*`), given the plan.
   * The default section keeps its selector, grids and alignment around them.
   */
  renderItem?: (plan: UIPlanEntry) => ReactNode;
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

  // Read once, like any initial value: a later prop change does not move the
  // cards.
  const [explicitDefaultCycle] = useState(
    () => defaultCycle ?? provider?.defaultCycle,
  );
  // The person's own pick. Until they make one, the cards follow the starting
  // cycle, which can change when the subscription loads after mount.
  const [pickedCycle, setPickedCycle] = useState<RecurringCycle | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(
    defaultGroup ?? null,
  );
  const [isActionLoading, setIsActionLoading] = useState(false);
  // Guards the billing mutations against double submission. A ref, not state:
  // two clicks landing in the same React batch both read the same rendered
  // state, so only a synchronously-updated ref can reject the second one.
  const actionInFlightRef = useRef(false);
  // The confirmation dialogs drop their built-in classes when unstyled.
  const dialogClass = (part: keyof typeof confirmDialogClasses) =>
    unstyled ? "" : confirmDialogClasses[part];
  // Each failure is a new value, also with the same message, so the alert
  // below is announced and scrolled into view again.
  const [actionError, setActionError] = useReducer(
    (_: BillingFailure | null, message: string | null) =>
      message == null ? null : billingFailure(message),
    null,
  );
  const actionErrorBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (actionError) {
      actionErrorBox.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [actionError]);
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
  const canCheckoutRef = useRef(canCheckout);
  useIsomorphicInsertionEffect(() => {
    canChangeRef.current = canChange;
    canCheckoutRef.current = canCheckout;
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
  const availableCycles = useMemo(
    () => deriveAvailableCycles(visiblePlans),
    [visiblePlans],
  );
  const startingCycle = useMemo(
    () =>
      resolveStartingCycle({
        defaultCycle: explicitDefaultCycle,
        subscription: matchedSubscription,
        plans,
        availableCycles,
      }),
    [availableCycles, explicitDefaultCycle, matchedSubscription, plans],
  );
  const selectedCycle = pickedCycle ?? startingCycle;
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
      setPickedCycle(nextEffectiveCycle);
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
      }),
    [activeOrScheduledPlanIds, activePlanId, groupItems, model, plans],
  );

  const clampCycleForGroup = useCallback(
    (groupId: string | null) => {
      // The group the cards will render: an unregistered ID falls back to the
      // first group, as it does when rendering.
      const targetCycles = getCyclesForGroup(
        resolveActiveGroupId({ groupItems, requestedGroupId: groupId }),
      );
      // Only a root without an explicit default follows the subscription; one
      // with a default keeps clamping into a stored pick, as before.
      if (
        cycle == null &&
        pickedCycle == null &&
        explicitDefaultCycle == null
      ) {
        // Nothing to store: the cards keep following the starting cycle,
        // which the new group's cycles derive again. A yearly subscriber who
        // visits a monthly-only group comes back to the yearly cycle.
        const nextCycle = resolveFollowedCycle({
          defaultCycle: explicitDefaultCycle,
          subscription: matchedSubscription,
          plans,
          availableCycles: targetCycles,
        });
        if (nextCycle !== effectiveCycle) onCycleChange?.(nextCycle);
        return;
      }
      const requestedCycle = cycle ?? selectedCycle;
      if (targetCycles.length === 0 || targetCycles.includes(requestedCycle)) {
        return;
      }
      const nextCycle = targetCycles[0];
      if (!nextCycle) return;
      if (cycle == null) {
        setPickedCycle(nextCycle);
      }
      onCycleChange?.(nextCycle);
    },
    [
      cycle,
      effectiveCycle,
      explicitDefaultCycle,
      getCyclesForGroup,
      groupItems,
      matchedSubscription,
      onCycleChange,
      pickedCycle,
      plans,
      selectedCycle,
    ],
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
    ) => {
      if (actionInFlightRef.current) return;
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
          setActionError(
            getBillingErrorMessage(
              error,
              resolvedI18n.labels.subscription.checkoutFailed,
              resolvedI18n.labels.subscription,
            ),
          );
          return;
        }
        if (!proceed) return;
      }
      // Checked here, after the guard, so a click, a resumed intent and a
      // guard that awaited all meet the same permission before anything goes
      // out.
      if (!canCheckoutRef.current) return;
      if (actionInFlightRef.current) return;
      actionInFlightRef.current = true;
      setIsActionLoading(true);
      setActionError(null);
      try {
        const { url } = await billingGate.send(
          { startedFor: checkoutEntityId, bills: checkoutEntityId },
          () =>
            client.action(checkoutLinkRef, {
              productId,
              ...(checkoutEntityId !== undefined
                ? { entityId: checkoutEntityId }
                : {}),
              ...expectedEntityArg(checkoutExpectedEntityId),
              ...(successUrl ? { successUrl } : {}),
              fallbackSuccessUrl: getFallbackSuccessUrl(),
              theme: getPreferredTheme(),
              ...(checkoutUnits != null ? { units: checkoutUnits } : {}),
            }),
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
        setActionError(
          getBillingErrorMessage(
            error,
            resolvedI18n.labels.subscription.checkoutFailed,
            resolvedI18n.labels.subscription,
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
      resolvedI18n.labels.subscription,
    ],
  );

  // Pending checkout resume after auth.
  // Reads without consuming and clears only once the checkout is actually
  // started: under StrictMode the effect runs twice, and a consuming read on the
  // first run would throw the intent away before anything could resume it.
  const pendingCheckoutHandled = useRef(false);
  // A `Subscription.Item` registers its plan from its own effect, which runs
  // in the same commit as this root's effects, before its plan is part of
  // `plans`. So the intent is judged one commit later, against the plans the
  // items registered: the first effect only asks for that commit.
  const [resumeCheck, setResumeCheck] = useState(0);
  useEffect(() => {
    if (!model?.user || pendingCheckoutHandled.current) return;
    if (!pendingCheckout.peek()) return;
    queueMicrotask(() => setResumeCheck((count) => count + 1));
  }, [model?.user]);
  useEffect(() => {
    if (resumeCheck === 0 || !model?.user) return;
    if (pendingCheckoutHandled.current) return;
    const pending = pendingCheckout.peek();
    // An intent saved for another entity is left for the root that bills it.
    if (!pending || !isCheckoutIntentFor(pending, entityId)) return;
    pendingCheckoutHandled.current = true;
    const decision = resolveSavedCheckout({
      visiblePlans,
      productId: pending.productId,
      subscribed: ownsActiveSubscription,
    });
    if (decision === "leave") return;
    pendingCheckout.clear();
    if (decision === "drop") return;
    // Deferred so the effect body does not update state synchronously, and
    // deliberately NOT cleared on cleanup: StrictMode's simulated unmount would
    // cancel the resume, and the ref guard above already prevents a duplicate.
    setTimeout(() => {
      void startCheckout(
        pending.productId,
        pending.units,
        pending.expectedEntityId,
      );
    }, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeCheck]);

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
          getBillingErrorMessage(
            cause,
            resolvedI18n.labels.subscription.activateFailed ??
              "Activation failed",
            resolvedI18n.labels.subscription,
          ),
        );
      }
    },
    [activateAppPlanRef, billingGate, client, resolvedI18n.labels.subscription],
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
      const appPlanId = payload.appPlanId;
      const subscriptionLabels = resolvedI18n.labels.subscription;
      // A guard that throws shows its error like the action would.
      try {
        // Consent gate: onBeforePlanChange
        if (resolvedOnBeforePlanChange) {
          const proceed = await resolvedOnBeforePlanChange({
            fromPlanId: activePlanId,
            toPlanId: payload.plan.planId,
            productId: payload.productId,
            appPlanId,
            units: payload.units,
          });
          if (!proceed) return;
        }
        // Consent gate: onBeforePlanActivation
        if (resolvedOnBeforePlanActivation && appPlanId) {
          const proceed = await resolvedOnBeforePlanActivation({
            planId: appPlanId,
          });
          if (!proceed) return;
        }
      } catch (error) {
        setActionError(
          getBillingErrorMessage(
            error,
            appPlanId && !matchedSubscription?.id
              ? (subscriptionLabels.activateFailed ?? "Activation failed")
              : subscriptionLabels.switchFailed,
            subscriptionLabels,
          ),
        );
        return;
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
      resolvedI18n.labels.subscription,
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
        getBillingErrorMessage(
          error,
          update.kind === "plan-switch"
            ? resolvedI18n.labels.subscription.switchFailed
            : resolvedI18n.labels.subscription.unitUpdateFailed,
          resolvedI18n.labels.subscription,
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
    resolvedI18n.labels.subscription,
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
        getBillingErrorMessage(
          error,
          resolvedI18n.labels.subscription.cancelFailed,
          resolvedI18n.labels.subscription,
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
    resolvedI18n.labels.subscription,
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
        getBillingErrorMessage(
          error,
          resolvedI18n.labels.subscription.resumeFailed,
          resolvedI18n.labels.subscription,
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
    resolvedI18n.labels.subscription,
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
        getBillingErrorMessage(
          error,
          resolvedI18n.labels.subscription.resumeFailed,
          resolvedI18n.labels.subscription,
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
    resolvedI18n.labels.subscription,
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
      reserveTrialCaption: (plan: UIPlanEntry) =>
        reservesTrialCaption(visiblePlans, plan),
      sectionLayout: pricingSectionLayout(visiblePlans, showUnitPicker),
      isGroupSubscribed: ownsActiveSubscription,
      disableCheckout: !canCheckout,
      disableSwitch: !canChange,
      disableUnits: !canUpdateUnits,
      unstyled,
      canSwitchPlan: updateRef != null,
      canActivatePlan: activateAppPlanRef != null,
      classes: classNames ?? EMPTY_CLASSES,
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
      classNames,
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
        {/* Announced, and scrolled into view: the action that failed can be far below. */}
        {actionError && (
          <div
            key={actionError.id}
            ref={actionErrorBox}
            role="alert"
            className={partClass(
              unstyled,
              actionErrorClasses,
              classNames?.actionError,
            )}
          >
            {actionError.message}
          </div>
        )}

        {!model ? (
          <p className={unstyled ? "" : "creem-base:text-sm"}>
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
                unstyled={unstyled}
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
                // The default section's selector keeps this space too.
                className={unstyled ? "" : "creem-base:mb-6"}
              />
            )}

            {children ? (
              children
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
                canSwitchPlan={updateRef != null}
                canActivatePlan={activateAppPlanRef != null}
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
                unstyled={unstyled}
                classNames={classNames}
                renderItem={renderItem}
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
                <Dialog.Backdrop className={dialogClass("backdrop")} />
                <Dialog.Positioner className={dialogClass("positioner")}>
                  <Dialog.Content className={dialogClass("content")}>
                    <Dialog.CloseTrigger
                      className={dialogClass("close")}
                      aria-label={resolvedI18n.labels.accessibility.closeDialog}
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="none"
                        width="16"
                        height="16"
                        className={dialogClass("closeIcon")}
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
                    <Dialog.Title className={dialogClass("title")}>
                      {resolvedI18n.labels.subscription.dialogs.cancelTitle}
                    </Dialog.Title>
                    <Dialog.Description className={dialogClass("description")}>
                      {cancelDescription}
                    </Dialog.Description>
                    <div className={dialogClass("actions")}>
                      <button
                        type="button"
                        className={dialogClass("danger")}
                        onClick={confirmCancelSubscription}
                      >
                        {resolvedI18n.labels.subscription.dialogs.confirmCancel}
                      </button>
                      <Dialog.CloseTrigger className={dialogClass("dismiss")}>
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
                <Dialog.Backdrop className={dialogClass("backdrop")} />
                <Dialog.Positioner className={dialogClass("positioner")}>
                  <Dialog.Content className={dialogClass("content")}>
                    <Dialog.CloseTrigger
                      className={dialogClass("close")}
                      aria-label={resolvedI18n.labels.accessibility.closeDialog}
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="none"
                        width="16"
                        height="16"
                        className={dialogClass("closeIcon")}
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
                    <Dialog.Title className={dialogClass("title")}>
                      {updateSummary?.title}
                    </Dialog.Title>
                    {updateSummary && (
                      <>
                        <div className={dialogClass("change")}>
                          <span className={dialogClass("changeFrom")}>
                            {updateSummary.currentLabel}
                          </span>
                          {updateSummary.currentCaption && (
                            <span className={dialogClass("changeMeta")}>
                              {updateSummary.currentCaption}
                            </span>
                          )}
                          <span className={dialogClass("changeMeta")}>
                            {"\u2192"}
                          </span>
                          <span className={dialogClass("changeTo")}>
                            {updateSummary.newLabel}
                          </span>
                          {updateSummary.newCaption && (
                            <span className={dialogClass("changeMeta")}>
                              {updateSummary.newCaption}
                            </span>
                          )}
                        </div>
                        <Dialog.Description
                          className={dialogClass("description")}
                        >
                          {updateSummary.description}
                          {updateSummary.dateNote && (
                            <> {updateSummary.dateNote}</>
                          )}
                        </Dialog.Description>
                      </>
                    )}
                    <div className={dialogClass("actions")}>
                      <button
                        type="button"
                        className={dialogClass("confirm")}
                        onClick={confirmUpdate}
                      >
                        {updateSummary?.confirmLabel ??
                          resolvedI18n.labels.common.confirm}
                      </button>
                      <Dialog.CloseTrigger className={dialogClass("dismiss")}>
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
