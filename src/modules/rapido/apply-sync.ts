/**
 * Write a Rapido sync to a Doll Up order: metadata, payment, delivery.
 *
 * planRapidoSync (pure, unit-tested) decides; this file only performs it. The
 * delivery part mirrors markOrderDelivered() in dollup-admin
 * (dm_status "ready" + a Medusa fulfillment, dm_delivered for manual-only
 * orders) and also marks the fulfillment delivered, so the storefront's track
 * page reaches Delivered. Taken from the Aug branch feat/rapido-delivered-status
 * (4eea4d7) without its payment part.
 *
 * Medusa merges metadata on update: we send only the keys that change, and ""
 * removes a key.
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import {
  createOrderFulfillmentWorkflow,
  createOrderPaymentCollectionWorkflow,
  markOrderFulfillmentAsDeliveredWorkflow,
  markPaymentCollectionAsPaid,
} from "@medusajs/medusa/core-flows"

import type { RapidoOrderState } from "./client"
import { loadOrderSnapshots } from "./find-orders"
import { withOrderLock } from "./order-lock"
import { amountToPay, pendingFromSummary } from "./payment-amount"
import { planRapidoSync, type OrderSnapshot, type SyncPlan } from "./sync-plan"

const STOCK_LOCATION_ID =
  process.env.MEDUSA_DEFAULT_STOCK_LOCATION_ID ??
  "sloc_01KN48PYHQ0DTXXN2N0JWZSAYV"

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * Record up to `amount` rupees as paid on the order (payment collection +
 * mark paid), never more than Medusa says is outstanding. Returns what was
 * recorded: 0 when the order is already fully paid. Throws when the
 * outstanding amount can't be read.
 */
export async function payCodAmount(
  scope: MedusaContainer,
  orderId: string,
  amount: number,
): Promise<number> {
  const query = scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "order",
    fields: ["id", "summary"],
    filters: { id: orderId },
  })
  const summary = (data?.[0] as { summary?: Parameters<typeof pendingFromSummary>[0] } | undefined)
    ?.summary
  const toPay = amountToPay(amount, pendingFromSummary(summary))
  if (toPay === null) {
    throw new Error("couldn't read the order's outstanding amount; nothing recorded")
  }
  if (toPay <= 0) return 0

  const { result } = await createOrderPaymentCollectionWorkflow(scope).run({
    input: { order_id: orderId, amount: toPay },
  })
  const collection = Array.isArray(result) ? result[0] : result
  const collectionId = (collection as { id?: string } | undefined)?.id
  if (!collectionId) {
    throw new Error("payment collection created but no id was returned")
  }
  await markPaymentCollectionAsPaid(scope).run({
    input: { order_id: orderId, payment_collection_id: collectionId },
  })
  return toPay
}

type FulfillmentRow = {
  id: string
  canceled_at?: string | Date | null
  delivered_at?: string | Date | null
}

/** Admin's "Mark delivered", plus the fulfillment's delivered date. Never throws. */
async function markDeliveredFromRapido(
  scope: MedusaContainer,
  orderId: string,
): Promise<void> {
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER)
  const query = scope.resolve(ContainerRegistrationKeys.QUERY)
  const orderModule = scope.resolve(Modules.ORDER)

  try {
    await orderModule.updateOrders(orderId, {
      metadata: { dm_status: "ready", rapido_deliver_error: "" },
    })

    const { data: rows } = await query.graph({
      entity: "order",
      fields: [
        "id",
        "fulfillments.id",
        "fulfillments.canceled_at",
        "fulfillments.delivered_at",
      ],
      filters: { id: orderId },
    })
    const live = ((rows?.[0]?.fulfillments ?? []) as (FulfillmentRow | null)[])
      .filter((f): f is FulfillmentRow => !!f && !f.canceled_at)

    // Line quantities live on the OrderItem join, which query.graph doesn't
    // hydrate: retrieveOrder with the items relation does.
    const hydrated = (await orderModule.retrieveOrder(orderId, {
      select: ["id"],
      relations: ["items"],
    })) as {
      items?: Array<{ id: string; quantity: number; variant_id?: string | null }>
    }
    const items = (hydrated.items ?? [])
      .filter((it) => Number(it.quantity ?? 0) > 0 && it.variant_id)
      .map((it) => ({ id: it.id, quantity: Number(it.quantity) }))

    // Manual-only order: nothing Medusa can fulfil, the flag records delivery.
    if (live.length === 0 && items.length === 0) {
      await orderModule.updateOrders(orderId, { metadata: { dm_delivered: true } })
      return
    }

    let fulfillmentId = live[0]?.id
    if (!fulfillmentId) {
      const { result } = await createOrderFulfillmentWorkflow(scope).run({
        input: {
          order_id: orderId,
          items,
          location_id: STOCK_LOCATION_ID,
          no_notification: true,
        },
      })
      fulfillmentId = (result as { id: string }).id
    }
    if (!live[0]?.delivered_at) {
      await markOrderFulfillmentAsDeliveredWorkflow(scope).run({
        input: { orderId, fulfillmentId },
      })
    }
    logger.info(`[rapido/sync] order ${orderId} marked delivered`)
  } catch (err) {
    // Known causes: no stock reservation (old manual orders), shipping-profile
    // mismatches. The flag keeps the order visibly delivered in admin; the
    // breadcrumb says stock may need a look.
    const message = errorMessage(err)
    logger.error(
      `[rapido/sync] order ${orderId}: fulfillment failed, using dm_delivered — ${message}`,
    )
    try {
      await orderModule.updateOrders(orderId, {
        metadata: { dm_delivered: true, rapido_deliver_error: message },
      })
    } catch (writeErr) {
      logger.error(
        `[rapido/sync] order ${orderId}: fallback write failed too — ${errorMessage(writeErr)}`,
      )
    }
  }
}

/**
 * Re-read the order inside the per-order lock, plan, then write: payment
 * first (so a failure keeps the order unpaid), metadata, then delivery.
 * Throws when the order is gone or canceled.
 */
export async function applyRapidoSync(
  scope: MedusaContainer,
  order: OrderSnapshot,
  rapido: RapidoOrderState,
  opts: { statusOnly?: boolean } = {},
): Promise<SyncPlan> {
  return withOrderLock(order.id, async () => {
    const logger = scope.resolve(ContainerRegistrationKeys.LOGGER)
    const orderModule = scope.resolve(Modules.ORDER)

    const [fresh] = await loadOrderSnapshots(scope, { ids: [order.id] })
    if (!fresh) throw new Error(`order ${order.id} not found or canceled`)

    const plan = planRapidoSync(fresh, rapido, new Date(), opts)
    const patch = { ...plan.metadata }

    if (plan.payCod != null) {
      try {
        const paid = await payCodAmount(scope, fresh.id, plan.payCod)
        if (paid === 0) plan.changes.push("already fully paid in Medusa: no new payment")
        else if (paid < plan.payCod) plan.changes.push(`paid Rs ${paid} (what was outstanding)`)
        patch.rapido_payment_error = ""
      } catch (err) {
        // Left unpaid, method untouched, for a human to look at.
        const message = errorMessage(err)
        delete patch.sale_type
        delete patch.rapido_payment_auto
        delete patch.payment_method
        patch.rapido_payment_error = message
        plan.changes.push(`payment failed: ${message}`)
        logger.error(
          `[rapido/sync] order ${fresh.id}: recording Rs ${plan.payCod} failed, left unpaid — ${message}`,
        )
      }
    }

    await orderModule.updateOrders(fresh.id, { metadata: patch })

    if (plan.markDelivered) await markDeliveredFromRapido(scope, fresh.id)

    if (plan.changes.length > 0) {
      logger.info(
        `[rapido/sync] order ${fresh.id} (${rapido.orderNumber}): ${plan.changes.join("; ")}`,
      )
    }
    return plan
  })
}
