import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { createdSinceFor } from "../orders-by-delivery-date/select"
import {
  fulfillmentStatusOf,
  parseSummaryWindow,
  pickWindowIds,
  toSummary,
} from "./summaries"

/**
 * GET /admin/dollup/order-summaries
 *   ?created_from=yyyy-mm-dd&created_to=yyyy-mm-dd   (Mauritius days, ≤ 100 days)
 *   [&due_from=yyyy-mm-dd&due_to=yyyy-mm-dd]         (delivery days, ≤ 62 days)
 *   [&fulfillment=1]                                 (add fulfillment_status)
 *
 * One small summary per order of dollup-admin's prep/planning window: every
 * order created in the window, plus the non-cancelled orders taken earlier
 * (up to a year) whose delivery day is in the due range. Each summary carries
 * id, created_at, status, the metadata the admin's rules read (dm_status,
 * delivery_method, delivery_date, replaced_by_order_id) and, with
 * fulfillment=1, the fulfillment_status Medusa's order list would show (null
 * when it can't be told for sure).
 *
 * The admin applies its own rules to these and loads only the orders it keeps
 * through /admin/orders, by id, instead of reading the whole window there.
 */
export const GET = async (
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
) => {
  const window = parseSummaryWindow(req.query as Record<string, unknown>)
  if ("error" in window) {
    res.status(400).json({ message: window.error })
    return
  }

  const createdStart = new Date(
    Date.parse(`${window.created.from}T00:00:00.000+04:00`),
  ).toISOString()
  const dueStart = window.due ? createdSinceFor(window.due.from) : createdStart
  const since = dueStart < createdStart ? dueStart : createdStart

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "order",
    fields: ["id", "status", "created_at", "metadata"],
    filters: { created_at: { $gte: since } },
  })
  const orders = (data ?? []).filter(
    (o): o is NonNullable<typeof o> => o != null,
  )
  const ids = pickWindowIds(orders, window)

  const statusById = new Map<string, string | null>()
  if (window.withStatus && ids.length > 0) {
    // The same fields Medusa's order list reads to work out the status.
    const { data: withFulfillments } = await query.graph({
      entity: "order",
      fields: [
        "id",
        "items.*",
        "fulfillments.packed_at",
        "fulfillments.shipped_at",
        "fulfillments.delivered_at",
        "fulfillments.canceled_at",
      ],
      filters: { id: ids },
    })
    for (const o of withFulfillments ?? []) {
      if (o) statusById.set(o.id, fulfillmentStatusOf(o))
    }
  }

  const byId = new Map(orders.map((o) => [o.id, o]))
  res.json({
    orders: ids.map((id) =>
      toSummary(
        byId.get(id)!,
        window.withStatus ? (statusById.get(id) ?? null) : undefined,
      ),
    ),
  })
}
