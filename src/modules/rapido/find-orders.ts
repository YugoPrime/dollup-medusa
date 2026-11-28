/**
 * Read Doll Up orders as the small snapshots the Rapido planners work on.
 *
 * query.graph can't filter on metadata, so lookups by RPD number read the
 * orders of the last year (id, display_id, status, created_at, metadata and
 * fulfillment dates only: cheap) and pick in JS. Same pattern as
 * src/api/admin/dollup/orders-by-delivery-date.
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import type { OrderSnapshot } from "./sync-plan"

const DAY_MS = 24 * 60 * 60 * 1000

type FulfillmentLike = { canceled_at?: unknown; delivered_at?: unknown }

type OrderRow = {
  id: string
  display_id?: number | null
  status?: string | null
  created_at?: string | Date | null
  metadata?: Record<string, unknown> | null
  fulfillments?: (FulfillmentLike | null)[] | null
}

export type SnapshotFilter = {
  ids?: string[]
  rapidoNumbers?: string[]
  /** ISO date; default one year ago. Ignored when `ids` is given. */
  createdSince?: string
}

export function pickRapidoNumber(meta: Record<string, unknown>): string | null {
  const n = meta?.rapido_order_number
  if (typeof n !== "string") return null
  const t = n.trim()
  return t ? t : null
}

/**
 * Doll Up already shows the order delivered: a live fulfillment marked
 * delivered, the manual-only flag, or admin's "Mark delivered" (a live
 * fulfillment + dm_status "ready").
 */
export function isDeliveredSnapshot(
  fulfillments: FulfillmentLike[],
  metadata: Record<string, unknown>,
): boolean {
  const live = fulfillments.filter((f) => f && !f.canceled_at)
  if (live.some((f) => !!f.delivered_at)) return true
  if (metadata?.dm_delivered === true) return true
  return live.length > 0 && metadata?.dm_status === "ready"
}

function toSnapshot(row: OrderRow): OrderSnapshot {
  const metadata = (row.metadata ?? {}) as Record<string, unknown>
  const created = row.created_at ? new Date(row.created_at) : new Date(0)
  return {
    id: row.id,
    displayId: typeof row.display_id === "number" ? row.display_id : null,
    createdAt: created.toISOString(),
    metadata,
    delivered: isDeliveredSnapshot(
      (row.fulfillments ?? []).filter((f): f is FulfillmentLike => !!f),
      metadata,
    ),
  }
}

/** Non-canceled orders as snapshots. Canceled orders are never synced or paid. */
export async function loadOrderSnapshots(
  scope: MedusaContainer,
  filter: SnapshotFilter,
): Promise<OrderSnapshot[]> {
  if (filter.ids && filter.ids.length === 0) return []
  if (filter.rapidoNumbers && filter.rapidoNumbers.length === 0) return []

  const query = scope.resolve(ContainerRegistrationKeys.QUERY)
  const filters: Record<string, unknown> = filter.ids
    ? { id: filter.ids }
    : {
        created_at: {
          $gte:
            filter.createdSince ??
            new Date(Date.now() - 365 * DAY_MS).toISOString(),
        },
      }

  const { data } = await query.graph({
    entity: "order",
    fields: [
      "id",
      "display_id",
      "status",
      "created_at",
      "metadata",
      "fulfillments.canceled_at",
      "fulfillments.delivered_at",
    ],
    filters,
  })

  const wanted = filter.rapidoNumbers ? new Set(filter.rapidoNumbers) : null
  return ((data ?? []) as unknown as (OrderRow | null)[])
    .filter((o): o is OrderRow => !!o && o.status !== "canceled")
    .map(toSnapshot)
    .filter((s) => !wanted || wanted.has(pickRapidoNumber(s.metadata) ?? ""))
}
