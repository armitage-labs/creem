import { ConvexError } from "convex/values";

/**
 * The entity a billing call was started for, and the entity it bills.
 * `undefined` is the caller's default entity: every subscription command
 * (update, cancel, resume, undo, app-plan activation) bills it, a checkout
 * bills the entity its root named when the person chose.
 */
export type BillingCall = {
  startedFor: string | undefined;
  bills: string | undefined;
};

/** What a refused call throws, shown where the action's error is shown. */
export const BILLING_SCOPE_CHANGED_MESSAGE =
  "The billing entity changed, so nothing was sent";

/** The `ConvexError` code of a call refused for another entity. */
export const ENTITY_CHANGED_ERROR_CODE = "entity-changed";

/**
 * The error of a call refused because it would act on another entity than
 * the one the widget showed: by the client gate, or by the server comparing
 * `expectedEntityId` with the entity it bills.
 */
export const entityChangedError = () =>
  new ConvexError({
    code: ENTITY_CHANGED_ERROR_CODE,
    message: BILLING_SCOPE_CHANGED_MESSAGE,
  });

/**
 * The server side of `expectedEntityId`: refuse a call whose billed entity
 * isn't the one the widget showed. A call without it isn't checked.
 */
export const assertExpectedEntity = (
  billedEntityId: string,
  expectedEntityId: string | undefined,
): void => {
  if (expectedEntityId !== undefined && expectedEntityId !== billedEntityId) {
    throw entityChangedError();
  }
};

/**
 * The one way a root sends a billing mutation or a checkout. A call goes out
 * only while the root still bills the entity it was started for, and bills
 * that same entity: so no call reaches the default entity while the root
 * names another one, whatever path or composed part started it.
 */
export type BillingGate = {
  /** The entity the root bills now: `undefined` for the default one. */
  entityId: () => string | undefined;
  /** Whether a call started now for the default entity would go out. */
  allowsDefaultEntity: () => boolean;
  send: <T>(call: BillingCall, request: () => Promise<T>) => Promise<T>;
};

export const createBillingGate = (
  currentEntityId: () => string | undefined,
  /** False once the root is gone: nothing it started is sent after that. */
  isOpen: () => boolean = () => true,
): BillingGate => ({
  entityId: currentEntityId,
  allowsDefaultEntity: () => isOpen() && currentEntityId() === undefined,
  send: async (call, request) => {
    const current = currentEntityId();
    if (!isOpen() || call.startedFor !== current || call.bills !== current) {
      throw entityChangedError();
    }
    return await request();
  },
});

/**
 * A call's `expectedEntityId`: the entity the widget showed when the person
 * acted. Nothing when it showed none yet (signed out, or not loaded).
 */
export const expectedEntityArg = (
  entityId: string | undefined,
): { expectedEntityId?: string } =>
  entityId === undefined ? {} : { expectedEntityId: entityId };
