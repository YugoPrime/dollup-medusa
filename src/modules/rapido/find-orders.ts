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

function iso(d: string | Date | null | undefined): string {
  return (d ? new Date(d) : new Date(0)).toISOString()
}

function replacesId(meta: Record<string, unknown> | null | undefined): string | null {
  const r = meta?.replaces_order_id
  return typeof r === "string" && r !== "" ? r : null
}

/**
 * The date each order's 2 Nov rule is checked against. A heavy edit cancels
 * the order and creates a new one with metadata.replaces_order_id; the VAT
 * export (dollup-admin scripts/vat-export.mts) dates the sale by the ROOT
 * original's created_at, so this does too. An original that can't be found,
 * or a loop, gives null (the payment method is then kept).
 */
export function resolveRuleDates(
  rows: { id: string; created_at?: string | Date | null; metadata?: Record<string, unknown> | null }[],
): Map<string, string | null> {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const out = new Map<string, string | null>()
  for (const row of rows) {
    const seen = new Set<string>([row.id])
    let cur = row
    let date: string | null = null
    for (;;) {
      const rid = replacesId(cur.metadata)
      if (!rid) {
        date = iso(cur.created_at)
        break
      }
      const prev = byId.get(rid)
      if (!prev || seen.has(rid)) break
      seen.add(rid)
      cur = prev
    }
    out.set(row.id, date)
  }
  return out
}

function toSnapshot(row: OrderRow, ruleDate: string | null): OrderSnapshot {
  const metadata = (row.metadata ?? {}) as Record<string, unknown>
  return {
    id: row.id,
    displayId: typeof row.display_id === "number" ? row.display_id : null,
    createdAt: iso(row.created_at),
    ruleDate,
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

  const fields = [
    "id",
    "display_id",
    "status",
    "created_at",
    "metadata",
    "fulfillments.canceled_at",
    "fulfillments.delivered_at",
  ]
  const { data } = await query.graph({ entity: "order", fields, filters })
  const rows = ((data ?? []) as unknown as (OrderRow | null)[]).filter(
    (o): o is OrderRow => !!o,
  )

  // Heavy-edit originals (canceled, possibly older than the window) are
  // needed only for their creation dates: fetch the missing ones by id.
  const all = new Map(rows.map((r) => [r.id, r]))
  for (let round = 0; round < 5; round++) {
    const missing = [...all.values()]
      .map((r) => replacesId(r.metadata))
      .filter((id): id is string => !!id && !all.has(id))
    if (missing.length === 0) break
    const { data: originals } = await query.graph({
      entity: "order",
      fields: ["id", "created_at", "metadata"],
      filters: { id: [...new Set(missing)] },
    })
    const found = ((originals ?? []) as unknown as (OrderRow | null)[]).filter(
      (o): o is OrderRow => !!o,
    )
    if (found.length === 0) break
    for (const o of found) all.set(o.id, o)
  }
  const ruleDates = resolveRuleDates([...all.values()])

  const wanted = filter.rapidoNumbers ? new Set(filter.rapidoNumbers) : null
  return rows
    .filter((o) => o.status !== "canceled")
    .map((o) => toSnapshot(o, ruleDates.get(o.id) ?? null))
    .filter((s) => !wanted || wanted.has(pickRapidoNumber(s.metadata) ?? ""))
}
