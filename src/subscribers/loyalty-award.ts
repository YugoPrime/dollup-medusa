import type {
  SubscriberArgs,
  SubscriberConfig,
} from "@medusajs/framework/subscribers"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

import { LOYALTY_MODULE } from "../modules/loyalty"
import { loyaltyMultiplier } from "../lib/loyalty-multiplier"
import { isNonWebsiteOrder } from "../lib/review-rules"
import type LoyaltyModuleService from "../modules/loyalty/service"

/**
 * Award loyalty points whenever an order is placed.
 *
 *   - Points = Math.floor(total * earn_rate_per_100_mur * multiplier / 100).
 *     The rate comes from the loyalty settings; the multiplier is 2 for
 *     website in-stock orders placed on advent double-points days
 *     (7, 14, 21 Dec 2026 MU), else 1 (see lib/loyalty-multiplier).
 *   - Mauritius (MUR) only; we are a single-region store today, but this
 *     guard means a future EUR/USD region won't accidentally start handing
 *     out points until product owners decide the rate.
 *   - Skipped when order.metadata.loyalty_skip === true (admin escape hatch
 *     for manual / test orders).
 *   - Skipped if the order has no customer_id (guest checkout).
 *   - Skipped for DM (dm_admin) and Hermes orders: only website orders earn.
 *   - Idempotent: awardPoints() checks for an existing earn-row tied to
 *     order_id and no-ops the second call.
 */
export default async function loyaltyAwardSubscriber({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const orderId = event.data?.id
  if (!orderId) {
    return
  }

  try {
    const orderModuleService = container.resolve(Modules.ORDER)
    const order = await orderModuleService.retrieveOrder(orderId, {
      select: [
        "id",
        "display_id",
        "customer_id",
        "currency_code",
        "total",
        "created_at",
        "metadata",
      ],
    })

    if (!order.customer_id) {
      // Guest order — nothing to credit.
      return
    }

    if (isNonWebsiteOrder((order.metadata as Record<string, unknown> | null) ?? null)) {
      logger.info(
        `[loyalty] no points for order ${order.id}: not a website order (${String(
          (order.metadata as Record<string, unknown>).source,
        )})`,
      )
      return
    }

    if (order.metadata && (order.metadata as Record<string, unknown>).loyalty_skip === true) {
      logger.info(
        `[loyalty] skipping award for order ${order.id} (loyalty_skip metadata flag)`,
      )
      return
    }

    const currency = (order.currency_code ?? "").toLowerCase()
    if (currency !== "mur") {
      // Non-MUR region — no points configured yet. Bail quietly.
      return
    }

    // BigNumberValue → number. Medusa serializes via toJSON() to a number,
    // but be defensive in case we hit a raw bignumber instance.
    const totalNumber = Number(order.total ?? 0)
    if (!Number.isFinite(totalNumber) || totalNumber <= 0) {
      return
    }

    const loyaltyService = container.resolve<LoyaltyModuleService>(
      LOYALTY_MODULE,
    )
    const settings = await loyaltyService.getSettings()
    const multiplier = loyaltyMultiplier({
      created_at: order.created_at as Date | string | null | undefined,
      metadata: order.metadata as Record<string, unknown> | null | undefined,
    })
    const points = Math.floor(
      (totalNumber * settings.earn_rate_per_100_mur * multiplier) / 100,
    )
    if (points <= 0) {
      return
    }

    await loyaltyService.awardPoints(order.customer_id, points, {
      orderId: order.id,
      reason: `Order #${order.display_id ?? order.id} completed${
        multiplier === 2 ? " (double points)" : ""
      }`,
    })

    logger.info(
      `[loyalty] awarded ${points} pts to customer ${order.customer_id} for order ${order.id}`,
    )
  } catch (err) {
    // Never let a loyalty failure tank the order pipeline. Log + swallow.
    logger.error(
      `[loyalty] failed to award points for order ${orderId}: ${
        (err as Error)?.message ?? err
      }`,
    )
  }
}

export const config: SubscriberConfig = {
  event: "order.placed",
  context: {
    subscriberId: "loyalty-award-on-order-placed",
  },
}
