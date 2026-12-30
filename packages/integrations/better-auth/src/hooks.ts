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
import type { CreemOptions, SubscriptionRecord } from "./types.js";

// These handlers log and rethrow database errors, so that the webhook endpoint can answer 500 and
// CREEM delivers the event again.

/**
 * Handle checkout.completed event
 * - Updates user with creemCustomerId (for first-time checkout)
 * - Creates or updates subscription record
 */
export async function onCheckoutCompleted(
  ctx: GenericEndpointContext,
  event: NormalizedCheckoutCompletedEvent,
  options: CreemOptions,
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
    let userUpdateError: unknown;
    try {
      const user = await ctx.context.adapter.findOne<{
        id: string;
        creemCustomerId?: string;
      }>({
        model: "user",
        where: [{ field: "id", value: referenceId }],
      });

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
      userUpdateError = error;
    }

    // Handle subscription if this is a recurring product
    if (checkout.subscription && checkout.order) {
      const subscriptionData = checkout.subscription;
      const orderId = typeof checkout.order === "object" ? checkout.order.id : checkout.order;
      const productId = checkout.product.id;

      if (subscriptionData.id) {
        const subscriptionUpdate = {
          productId: productId || "",
          referenceId,
          creemCustomerId: customerId,
          creemSubscriptionId: subscriptionData.id,
          creemOrderId: orderId,
          status: subscriptionData.status,
          cancelAtPeriodEnd: subscriptionData.status === "scheduled_cancel",
          periodStart: subscriptionData.current_period_start_date
            ? new Date(subscriptionData.current_period_start_date)
            : undefined,
          periodEnd: subscriptionData.current_period_end_date
            ? new Date(subscriptionData.current_period_end_date)
            : undefined,
        };

        // Try to find existing subscription by creemSubscriptionId
        const existingSubscription = await ctx.context.adapter.findOne<SubscriptionRecord>({
          model: "creem_subscription",
          where: [{ field: "creemSubscriptionId", value: subscriptionData.id }],
        });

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
          const newSubscription = await ctx.context.adapter.create<SubscriptionRecord>({
            model: "creem_subscription",
            data: subscriptionUpdate,
          });
          logger.info(`[creem] Created subscription ${newSubscription.id} from checkout`);
        }
      }
    }

    if (userUpdateError) throw userUpdateError;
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
 * Updates subscription status to trialing and marks user as having used a trial
 * for trial abuse prevention.
 */
export async function onSubscriptionTrialing(
  ctx: GenericEndpointContext,
  event: NormalizedSubscriptionTrialingEvent,
  options: CreemOptions,
) {
  try {
    return await updateSubscriptionFromEvent(ctx, event.object, "trialing", options);
  } finally {
    // Mark user as having used a trial (for trial abuse prevention)
    await markUserAsHadTrial(ctx, event.object, options);
  }
}

/**
 * Mark a user as having used a trial period.
 * This is used for automatic trial abuse prevention - once a user has had
 * a trial, they cannot receive another trial on any subscription plan.
 *
 * This function is idempotent - calling it multiple times for the same user
 * will not cause issues.
 */
async function markUserAsHadTrial(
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
    const user = await ctx.context.adapter.findOne<{
      id: string;
      hadTrial?: boolean;
    }>({
      model: "user",
      where: [{ field: "id", value: referenceId }],
    });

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
  await updateSubscriptionFromEvent(ctx, event.object, "canceled", options);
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
  return updateSubscriptionFromEvent(ctx, event.object, event.object.status, options);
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
  await updateSubscriptionFromEvent(ctx, event.object, "expired", options);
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
  await updateSubscriptionFromEvent(ctx, event.object, "unpaid", options);
}

/**
 * Handle subscription.update event
 * Updates subscription with latest information
 */
export async function onSubscriptionUpdate(
  ctx: GenericEndpointContext,
  event: NormalizedSubscriptionUpdateEvent,
  options: CreemOptions,
) {
  await updateSubscriptionFromEvent(ctx, event.object, event.object.status, options);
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
  await updateSubscriptionFromEvent(ctx, event.object, "past_due", options);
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
  await updateSubscriptionFromEvent(ctx, event.object, "paused", options);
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
) {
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

    // A delayed scheduled-cancellation event must not reopen a terminated subscription.
    if (
      status === "scheduled_cancel" &&
      (subscription.status === "canceled" || subscription.status === "expired")
    ) {
      logger.info(
        `[creem] Ignoring scheduled cancellation for terminated subscription ${subscription.id}`,
      );
      return false;
    }

    // `canceled` is final for a subscription. A late retry of an older event must not reopen it.
    if (
      subscription.status === "canceled" &&
      status !== "canceled" &&
      subscription.creemSubscriptionId === subscriptionData.id
    ) {
      logger.info(`[creem] Ignoring ${status} for canceled subscription ${subscription.id}`);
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

    // Update subscription
    const updated = await ctx.context.adapter
      .update({
        model: "creem_subscription",
        where: [
          { field: "id", value: subscription.id },
          // Also protect against a terminal event arriving between the lookup and this write.
          ...(status === "scheduled_cancel"
            ? [{ field: "status", operator: "not_in" as const, value: ["canceled", "expired"] }]
            : []),
        ],
        update: updateData,
      })
      .catch(async (error: unknown) => {
        // Prisma throws when the guarded write matches no row; other adapters return null.
        if (status === "scheduled_cancel") {
          const current = await ctx.context.adapter
            .findOne<SubscriptionRecord>({
              model: "creem_subscription",
              where: [{ field: "id", value: subscription.id }],
            })
            // Preserve the original write error if the diagnostic read also fails.
            .catch(() => null);
          if (current?.status === "canceled" || current?.status === "expired") return null;
        }
        throw error;
      });

    if (status === "scheduled_cancel" && !updated) {
      return false;
    }

    logger.info(`[creem] Updated subscription ${subscription.id} to status: ${status}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[creem] Webhook failed (subscription update): ${message}`);
    throw error;
  }
}
