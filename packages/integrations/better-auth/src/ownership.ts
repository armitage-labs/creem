import { APIError } from "better-auth/api";
import type { Creem } from "creem";
import type { SubscriptionRecord } from "./types.js";

type CreemSubscription = Awaited<ReturnType<Creem["subscriptions"]["get"]>>;

/**
 * The customer a signed-in user may act for: the one stored on their user
 * record. The endpoints call Creem with the merchant's API key, which can read
 * every customer of the store, so a requested ID is only ever a confirmation.
 */
export function resolveOwnedCustomerId(
  requestedId: string | undefined,
  storedId: string | null | undefined,
): string {
  if (!storedId) {
    throw new APIError("BAD_REQUEST", { message: "User must have a Creem customer ID" });
  }
  if (requestedId && requestedId !== storedId) {
    throw new APIError("FORBIDDEN", {
      message: "The customer ID does not belong to the signed-in user",
    });
  }
  return storedId;
}

/**
 * Resolve a requested subscription ID, or throw when it is not the user's.
 *
 * A stored record settles it. `hasAccessGranted` returns the record's own ID,
 * so that is accepted next to the Creem ID. Without a record (persistence off,
 * or a webhook that never arrived), the subscription's `referenceId` metadata
 * decides. The checkout endpoint sets it to the signed-in user.
 *
 * Returns the subscription when the check already fetched it.
 */
export async function resolveOwnedSubscription(
  creem: Creem,
  requestedId: string,
  userId: string,
  records: SubscriptionRecord[],
): Promise<{ id: string; subscription?: CreemSubscription }> {
  const record = records.find(
    ({ id, creemSubscriptionId }) => creemSubscriptionId === requestedId || id === requestedId,
  );
  if (record?.creemSubscriptionId) return { id: record.creemSubscriptionId };

  if (!record) {
    const subscription = await creem.subscriptions.get({ subscriptionId: requestedId });
    if (subscription.metadata?.referenceId === userId) return { id: requestedId, subscription };
  }

  throw new APIError("NOT_FOUND", { message: "No subscription found for this user" });
}
