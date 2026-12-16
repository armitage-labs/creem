import { ConvexError } from "convex/values";
import { ENTITY_CHANGED_ERROR_CODE } from "./billingGate.js";
import type { BillingLabels } from "./i18n.js";

type ConvexErrorData = {
  message?: unknown;
};

/**
 * Extracts the human-readable message from a thrown Convex error, falling back
 * to a generic string for non-Convex errors.
 *
 * Use it when surfacing billing failures in your own UI.
 */
export const getConvexErrorMessage = (
  error: unknown,
  fallback: string,
): string => {
  if (!(error instanceof ConvexError)) return fallback;
  if (typeof error.data === "string") return error.data;
  if (error.data && typeof error.data === "object" && "message" in error.data) {
    const message = (error.data as ConvexErrorData).message;
    if (typeof message === "string") return message;
  }
  return fallback;
};

/**
 * `code` of the ConvexError thrown when a customer-wide action, such as the
 * customer portal, is refused because other billing entities share the Creem
 * customer.
 */
export const SHARED_CUSTOMER_ERROR_CODE = "shared-customer";

/** Reads `data.code` from a thrown Convex error, if there is one. */
export const getConvexErrorCode = (error: unknown): string | undefined => {
  if (!(error instanceof ConvexError)) return undefined;
  const data: unknown = error.data;
  if (data && typeof data === "object" && "code" in data) {
    const code = (data as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return undefined;
};

/** An app label for `code`: an own string entry only, never an inherited one. */
const labelFor = (
  labels: Partial<Record<string, string>> | undefined,
  code: string,
): string | undefined => {
  if (!labels || !Object.hasOwn(labels, code)) return undefined;
  const label = labels[code];
  return typeof label === "string" && label !== "" ? label : undefined;
};

/**
 * The message a billing widget shows for a failed action: the app's label for
 * the error's code (`labels.subscription.errors`), the widget's own label for
 * that code (`codeLabels`, such as `portal.sharedCustomer`), the
 * `entityChanged` label for a call refused because the entity changed, the
 * server's message, or `fallback`, in that order.
 */
export const getBillingErrorMessage = (
  error: unknown,
  fallback: string,
  labels: Pick<BillingLabels["subscription"], "errors" | "entityChanged">,
  codeLabels?: Partial<Record<string, string>>,
): string => {
  const code = getConvexErrorCode(error);
  if (code) {
    const labelled =
      labelFor(labels.errors, code) ?? labelFor(codeLabels, code);
    if (labelled) return labelled;
    if (code === ENTITY_CHANGED_ERROR_CODE && labels.entityChanged) {
      return labels.entityChanged;
    }
  }
  return getConvexErrorMessage(error, fallback);
};

/** A failed action's message, with an identity of its own. */
export type BillingFailure = { message: string; id: number };

let nextFailureId = 0;

/**
 * Wraps a failure message in a new identity, so a second identical failure is
 * still a new one: the message is announced and scrolled into view again.
 */
export const billingFailure = (message: string): BillingFailure => ({
  message,
  id: (nextFailureId += 1),
});
