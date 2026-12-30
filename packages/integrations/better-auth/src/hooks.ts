import { type GenericEndpointContext, logger } from "better-auth";
import type {
  NormalizedCheckoutCompletedEvent,
  NormalizedSubscriptionActiveEvent,
  NormalizedSubscriptionTrialingEvent,
  NormalizedSubscriptionCanceledEvent,
  NormalizedSubscriptionScheduledCancelEvent,
  NormalizedSubscriptionPaidEvent,
  NormalizedSubscriptionExpiredEvent,
  NormalizedSubscriptionUnpaidEvent,
  NormalizedSubscriptionUpdateEvent,
  NormalizedSubscriptionPastDueEvent,
  NormalizedSubscriptionPausedEvent,
  NormalizedSubscriptionEntity,
  SubscriptionStatus,
} from "@creem_io/webhook-types";
import { isPaidUp } from "./late-events.js";
import type { CreemOptions, SubscriptionRecord } from "./types.js";

// These handlers log and rethrow database errors, so that the webhook endpoint can answer 500 and
// CREEM delivers the event again.

/**
 * Finds the user a `referenceId` points to. It can also be another application reference, such as a
 * workspace ID. Databases with UUID or numeric user IDs reject such a lookup instead of finding
 * nothing, which must not fail the webhook.
 */
async function findReferencedUser<T extends { id: string }>(
  ctx: GenericEndpointContext,
  referenceId: string,
): Promise<T | null> {
  const lookup = () =>
    ctx.context.adapter.findOne<T>({
      model: "user",
      where: [{ field: "id", value: referenceId }],
    });
  try {
    return await lookup();
  } catch (error) {
    // Rethrow if the table cannot be read, and try again in case the failure was temporary.
    try {
      await ctx.context.adapter.findMany({ model: "user", limit: 1 });
    } catch {
      throw error;
    }
    try {
      return await lookup();
    } catch {
      logger.warn(`[creem] referenceId ${referenceId} is not a user ID`);
      return null;
    }
  }
}

/**
 * Handle checkout.completed event
 * - Updates user with creemCustomerId (for first-time checkout)
 * - Creates or updates subscription record
 *
 * `getCurrent` returns the subscription's state from CREEM when the event is late.
 */
export async function onCheckoutCompleted(
  ctx: GenericEndpointContext,
  event: NormalizedCheckoutCompletedEvent,
  options: CreemOptions,
  getCurrent?: () => Promise<NormalizedSubscriptionEntity | undefined>,
) {
  // Skip database operations if persistSubscriptions is disabled
  const shouldPersist = options.persistSubscriptions !== false;

  if (!shouldPersist) {
    logger.info("[creem] Persistence disabled, skipping checkout.completed DB operations");
    return;
  }

  try {
    const checkout = event.object;

    // Customer is always expanded in webhook events
    const customerId = checkout.customer?.id;

    if (!customerId) {
      logger.warn("[creem] No customer ID in checkout.completed event");
      return;
    }

    // Extract referenceId from metadata
    const referenceId = checkout.metadata?.referenceId as string;

    if (!referenceId) {
      logger.warn("[creem] No referenceId in checkout.completed event");
      return;
    }

    logger.debug(
      `[creem] checkout.completed: customerId=${customerId}, referenceId=${referenceId}, hasSubscription=${!!checkout.subscription}`,
    );

    // Update user with creemCustomerId (if user exists). A failure is rethrown at the end, so that
    // it does not prevent storing the subscription.
    const userUpdateErrors: unknown[] = [];
    try {
      const user = await findReferencedUser<{ id: string; creemCustomerId?: string }>(
        ctx,
        referenceId,
      );

      if (user && !user.creemCustomerId) {
        await ctx.context.adapter.update({
          model: "user",
          where: [{ field: "id", value: referenceId }],
          update: {
            creemCustomerId: customerId,
          },
        });
        logger.info(`[creem] Updated user ${referenceId} with creemCustomerId: ${customerId}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[creem] Failed to update user with creemCustomerId: ${message}`);
      userUpdateErrors.push(error);
    }

    // Handle subscription if this is a recurring product
    if (checkout.subscription && checkout.order) {
      const subscriptionId = checkout.subscription.id;
      const orderId = typeof checkout.order === "object" ? checkout.order.id : checkout.order;

      if (subscriptionId) {
        // Try to find existing subscription by creemSubscriptionId
        const findExisting = () =>
          ctx.context.adapter.findOne<SubscriptionRecord>({
            model: "creem_subscription",
            where: [{ field: "creemSubscriptionId", value: subscriptionId }],
          });
        let existingSubscription = await findExisting();

        let current: NormalizedSubscriptionEntity | undefined;
        if (!existingSubscription) {
          current = await getCurrent?.();
          // The lookup takes a moment, in which another delivery can have created the row.
          if (current) existingSubscription = await findExisting();
        }

        if (existingSubscription) {
          // The row was written by an earlier delivery of this event or by a subscription event.
          // Its status, period and product are at least as recent as this snapshot, so a late
          // retry must not reset them.
          await ctx.context.adapter.update({
            model: "creem_subscription",
            where: [{ field: "id", value: existingSubscription.id }],
            update: { referenceId, creemCustomerId: customerId, creemOrderId: orderId },
          });
          logger.info(`[creem] Updated subscription ${existingSubscription.id} from checkout`);
        } else {
          // Create new subscription
          const subscriptionData = current ?? checkout.subscription;
          const productId = current?.product.id ?? checkout.product.id;
          const newSubscription = await ctx.context.adapter.create<SubscriptionRecord>({
            model: "creem_subscription",
            data: {
              productId: productId || "",
              referenceId,
              creemCustomerId: customerId,
              creemSubscriptionId: subscriptionId,
              creemOrderId: orderId,
              status: subscriptionData.status,
              cancelAtPeriodEnd: subscriptionData.status === "scheduled_cancel",
              periodStart: subscriptionData.current_period_start_date
                ? new Date(subscriptionData.current_period_start_date)
                : undefined,
              periodEnd: subscriptionData.current_period_end_date
                ? new Date(subscriptionData.current_period_end_date)
                : undefined,
            },
          });
          logger.info(`[creem] Created subscription ${newSubscription.id} from checkout`);
        }
      }
    }

    if (userUpdateErrors.length > 0) throw userUpdateErrors[0];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[creem] Webhook failed (checkout.completed): ${message}`);
    throw error;
  }
}

/**
 * Handle subscription.active event
 * Updates subscription status to active
 */
export async function onSubscriptionActive(
  ctx: GenericEndpointContext,
  event: NormalizedSubscriptionActiveEvent,
  options: CreemOptions,
) {
  return updateSubscriptionFromEvent(ctx, event.object, "active", options);
}

/**
 * Handle subscription.trialing event
 * Updates subscription status to trialing
 */
export async function onSubscriptionTrialing(
  ctx: GenericEndpointContext,
  event: NormalizedSubscriptionTrialingEvent,
  options: CreemOptions,
) {
  return updateSubscriptionFromEvent(ctx, event.object, "trialing", options);
}

/**
 * Mark a user as having used a trial period.
 * This is used for automatic trial abuse prevention - once a user has had
 * a trial, they cannot receive another trial on any subscription plan.
 *
 * This function is idempotent - calling it multiple times for the same user
 * will not cause issues.
 */
export async function markUserAsHadTrial(
  ctx: GenericEndpointContext,
  subscriptionData: NormalizedSubscriptionEntity,
  options: CreemOptions,
) {
  // Skip if persistence is disabled
  const shouldPersist = options.persistSubscriptions !== false;
  if (!shouldPersist) {
    return;
  }

  const referenceId = subscriptionData.metadata?.referenceId as string;
  if (!referenceId) {
    logger.warn("[creem] Cannot mark user as hadTrial - no referenceId in subscription metadata");
    return;
  }

  try {
    // Find the user
    const user = await findReferencedUser<{ id: string; hadTrial?: boolean }>(ctx, referenceId);

    if (!user) {
      logger.warn(
        `[creem] User not found for referenceId: ${referenceId}, cannot mark as hadTrial`,
      );
      return;
    }

    // Only update if not already marked (idempotent)
    if (!user.hadTrial) {
      await ctx.context.adapter.update({
        model: "user",
        where: [{ field: "id", value: referenceId }],
        update: {
          hadTrial: true,
        },
      });
      logger.info(`[creem] Marked user ${referenceId} as hadTrial=true`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[creem] Failed to mark user as hadTrial: ${message}`);
    throw error;
  }
}

/**
 * Handle subscription.canceled event
 * Updates subscription status to canceled
 */
export async function onSubscriptionCanceled(
  ctx: GenericEndpointContext,
  event: NormalizedSubscriptionCanceledEvent,
  options: CreemOptions,
) {
  return updateSubscriptionFromEvent(ctx, event.object, "canceled", options);
}

/**
 * Handle subscription.scheduled_cancel without revoking access.
 */
export async function onSubscriptionScheduledCancel(
  ctx: GenericEndpointContext,
  event: NormalizedSubscriptionScheduledCancelEvent,
  options: CreemOptions,
) {
  return updateSubscriptionFromEvent(ctx, event.object, "scheduled_cancel", options);
}

/**
 * Handle subscription.paid event
 * Updates subscription with latest payment information
 */
export async function onSubscriptionPaid(
  ctx: GenericEndpointContext,
  event: NormalizedSubscriptionPaidEvent,
  options: CreemOptions,
) {
  return updateSubscriptionFromEvent(ctx, event.object, event.object.status, options, {
    isPayment: true,
  });
}

/**
 * Handle subscription.expired event
 * Updates subscription status to expired
 */
export async function onSubscriptionExpired(
  ctx: GenericEndpointContext,
  event: NormalizedSubscriptionExpiredEvent,
  options: CreemOptions,
) {
  return updateSubscriptionFromEvent(ctx, event.object, "expired", options);
}

/**
 * Handle subscription.unpaid event
 * Updates subscription status to unpaid
 */
export async function onSubscriptionUnpaid(
  ctx: GenericEndpointContext,
  event: NormalizedSubscriptionUnpaidEvent,
  options: CreemOptions,
) {
  return updateSubscriptionFromEvent(ctx, event.object, "unpaid", options);
}

/**
 * Handle subscription.update event
 * Updates subscription with latest information
 */
export async function onSubscriptionUpdate(
  ctx: GenericEndpointContext,
  event: NormalizedSubscriptionUpdateEvent,
  options: CreemOptions,
  { isLate = false } = {},
) {
  return updateSubscriptionFromEvent(ctx, event.object, event.object.status, options, { isLate });
}

/**
 * Handle subscription.past_due event
 * Updates subscription status to past_due
 */
export async function onSubscriptionPastDue(
  ctx: GenericEndpointContext,
  event: NormalizedSubscriptionPastDueEvent,
  options: CreemOptions,
) {
  return updateSubscriptionFromEvent(ctx, event.object, "past_due", options);
}

/**
 * Handle subscription.paused event
 * Updates subscription status to paused
 */
export async function onSubscriptionPaused(
  ctx: GenericEndpointContext,
  event: NormalizedSubscriptionPausedEvent,
  options: CreemOptions,
) {
  return updateSubscriptionFromEvent(ctx, event.object, "paused", options);
}

/**
 * Helper function to update subscription from Creem webhook event.
 * Returns `false` when the event is out of date and must not change the stored subscription.
 */
async function updateSubscriptionFromEvent(
  ctx: GenericEndpointContext,
  subscriptionData: NormalizedSubscriptionEntity,
  status: SubscriptionStatus,
  options: CreemOptions,
  { isLate = false, isPayment = false } = {},
): Promise<false | void> {
  // Skip database operations if persistSubscriptions is disabled
  const shouldPersist = options.persistSubscriptions !== false;

  if (!shouldPersist) {
    logger.info("[creem] Persistence disabled, skipping subscription DB operations");
    return;
  }

  const referenceId = subscriptionData.metadata?.referenceId;

  if (!referenceId) {
    logger.warn("[creem] No referenceId in subscription event metadata");
    return;
  }

  try {
    // Customer and product are always expanded in webhook events
    const customerId = subscriptionData.customer.id;
    const productId = subscriptionData.product.id;

    logger.debug(`[creem] Subscription lookup: trying creemSubscriptionId=${subscriptionData.id}`);

    // Find subscription by creemSubscriptionId
    let subscription = await ctx.context.adapter.findOne<SubscriptionRecord>({
      model: "creem_subscription",
      where: [{ field: "creemSubscriptionId", value: subscriptionData.id }],
    });

    // If not found by creemSubscriptionId, try to find by creemCustomerId and productId
    if (!subscription && customerId) {
      logger.debug(`[creem] Subscription lookup: fallback to customerId=${customerId}`);
      const subscriptions = await ctx.context.adapter.findMany<SubscriptionRecord>({
        model: "creem_subscription",
        where: [{ field: "creemCustomerId", value: customerId }],
      });

      // Only link this product's row if it is not bound to another subscription.
      subscription =
        subscriptions.find(
          (sub: SubscriptionRecord) =>
            sub.productId === productId &&
            (!sub.creemSubscriptionId || sub.creemSubscriptionId === subscriptionData.id),
        ) ?? null;
    }

    if (!subscription) {
      logger.warn(`[creem] Subscription not found for creemSubscriptionId: ${subscriptionData.id}`);
      return;
    }

    // A delayed event must not reopen a terminated subscription. `canceled` is final, although CREEM
    // may still report the end of its last period as `expired`. An expired subscription can be
    // followed by a payment, but not by a scheduled cancellation. The status `scheduled_cancel`
    // alone does not tell the two apart: the customer can cancel right after the payment.
    const isNewPaidPeriod = (isLate || isPayment) && isPaidUp(subscriptionData);
    const terminalStatuses: string[] =
      status === "scheduled_cancel"
        ? isNewPaidPeriod
          ? ["canceled"]
          : ["canceled", "expired"]
        : status !== "canceled" &&
            status !== "expired" &&
            subscription.creemSubscriptionId === subscriptionData.id
          ? ["canceled"]
          : [];
    const isTerminated = (record: SubscriptionRecord | null | undefined) =>
      !!record && terminalStatuses.includes(record.status);

    if (isTerminated(subscription)) {
      logger.info(`[creem] Ignoring ${status} for terminated subscription ${subscription.id}`);
      return false;
    }

    // CREEM reports an unpaid period as `expired` without changing the subscription's own status, so
    // for a late event that status does not reopen the stored subscription. A paid period does.
    if (
      isLate &&
      subscription.status === "expired" &&
      status !== "canceled" &&
      !isPaidUp(subscriptionData)
    ) {
      logger.info(`[creem] Ignoring ${status} for expired subscription ${subscription.id}`);
      return false;
    }

    // Prepare update data
    const updateData: Partial<SubscriptionRecord> = {
      productId,
      status,
      cancelAtPeriodEnd: status === "scheduled_cancel",
      creemSubscriptionId: subscriptionData.id,
      creemCustomerId: customerId,
      periodStart: subscriptionData.current_period_start_date
        ? new Date(subscriptionData.current_period_start_date)
        : subscription.periodStart,
      periodEnd: subscriptionData.current_period_end_date
        ? new Date(subscriptionData.current_period_end_date)
        : subscription.periodEnd,
    };

    const readCurrent = () =>
      ctx.context.adapter.findOne<SubscriptionRecord>({
        model: "creem_subscription",
        where: [{ field: "id", value: subscription.id }],
      });

    // Update subscription
    const updated = await ctx.context.adapter
      .update<SubscriptionRecord>({
        model: "creem_subscription",
        where: [
          { field: "id", value: subscription.id },
          // Also protect against a terminal event arriving between the lookup and this write.
          // Not one `not_in` condition: Better Auth's Drizzle adapter breaks on it with MySQL.
          ...terminalStatuses.map((value) => ({
            field: "status",
            operator: "ne" as const,
            value,
          })),
        ],
        update: updateData,
      })
      .catch(async (error: unknown) => {
        // Prisma throws when the guarded write matches no row; other adapters return null.
        // Preserve the original write error if the diagnostic read also fails.
        const current = await readCurrent().catch(() => null);
        if (isTerminated(current)) return current;
        throw error;
      });

    // An adapter can return nothing although it stored the row: Drizzle with MySQL reads it back
    // with the conditions of the update. So look at the row itself.
    const stored = updated ?? (await readCurrent());
    if (isTerminated(stored)) return false;
    if (status === "scheduled_cancel" && stored?.status !== status) return false;

    logger.info(`[creem] Updated subscription ${subscription.id} to status: ${status}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[creem] Webhook failed (subscription update): ${message}`);
    throw error;
  }
}
