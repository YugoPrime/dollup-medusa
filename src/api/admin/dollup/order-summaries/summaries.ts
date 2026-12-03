// Lean order summaries for dollup-admin's prep and planning pages.
//
// Those pages used to read every order of the last ~60 days through
// /admin/orders (about 1.8 MB per 200 orders, 1–2.5 s a page) and then keep a
// small part in JS. This reads the same window through query.graph with only
// the fields their rules need, so the admin can load just the orders it keeps.

import {
  type DayRange,
  idsWithDeliveryDateBetween,
  isRealDay,
  muNoon,
  parseDayRange,
} from "../orders-by-delivery-date/select"

const DAY_MS = 24 * 60 * 60 * 1000
// The prep window is the widest caller: 60 days + the ±3-day date strip.
const MAX_CREATED_DAYS = 100

export type SummaryWindow = { created: DayRange; due: DayRange | null }

type OrderLike = {
  id: string
  status?: string | null
  created_at?: unknown
  metadata?: Record<string, unknown> | null
}

export type OrderSummary = {
  id: string
  created_at: string | null
  status: string | null
  fulfillment_status?: string | null
  metadata: Record<string, unknown>
}

export function parseSummaryWindow(
  query: Record<string, unknown>,
): (SummaryWindow & { withStatus: boolean }) | { error: string } {
  const { created_from: from, created_to: to } = query
  if (!isRealDay(from) || !isRealDay(to)) {
    return { error: "created_from and created_to must be days written yyyy-mm-dd" }
  }
  if (from > to) return { error: "created_from must not be after created_to" }
  if ((muNoon(to) - muNoon(from)) / DAY_MS > MAX_CREATED_DAYS) {
    return { error: `The creation window can't be longer than ${MAX_CREATED_DAYS} days` }
  }

  let due: DayRange | null = null
  if (query.due_from !== undefined || query.due_to !== undefined) {
    const range = parseDayRange({ from: query.due_from, to: query.due_to })
    if ("error" in range) return { error: `due_from/due_to: ${range.error}` }
    due = range
  }

  const withStatus = query.fulfillment === "1" || query.fulfillment === "true"
  return { created: { from, to }, due, withStatus }
}

function toMs(value: unknown): number {
  if (value instanceof Date) return value.getTime()
  return typeof value === "string" ? Date.parse(value) : Number.NaN
}

function toIso(value: unknown): string | null {
  const ms = toMs(value)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

/**
 * Ids of the orders the admin's window covers: every order created in the
 * window (Mauritius days, any status, as /admin/orders lists them), plus the
 * non-cancelled orders taken earlier whose delivery day is in `due`.
 */
export function pickWindowIds(orders: OrderLike[], window: SummaryWindow): string[] {
  const start = Date.parse(`${window.created.from}T00:00:00.000+04:00`)
  const end = Date.parse(`${window.created.to}T23:59:59.999+04:00`)
  const dated = new Set(
    window.due ? idsWithDeliveryDateBetween(orders, window.due.from, window.due.to) : [],
  )
  return orders
    .filter((o) => {
      const ms = toMs(o.created_at)
      return (ms >= start && ms <= end) || dated.has(o.id)
    })
    .map((o) => o.id)
}

// A quantity as query.graph returns it: a number, a numeric string, or a
// BigNumber raw object ({ value, precision }).
function quantity(value: unknown): number | undefined {
  let n: number | undefined
  if (typeof value === "number") n = value
  else if (typeof value === "string" && value.trim() !== "") n = Number(value)
  else if (value && typeof value === "object" && "value" in value) {
    n = Number((value as { value: unknown }).value)
  }
  return n !== undefined && Number.isFinite(n) ? n : undefined
}

type ItemLike = {
  quantity?: unknown
  raw_quantity?: unknown
  detail?: { fulfilled_quantity?: unknown; raw_fulfilled_quantity?: unknown } | null
}

// "missing" = some piece is not fulfilled yet; "unknown" = an item's
// quantities can't be read, so nobody can say.
function piecesState(items: unknown): "complete" | "missing" | "unknown" {
  if (!Array.isArray(items) || items.length === 0) return "unknown"
  let missing = false
  for (const it of items as ItemLike[]) {
    const ordered = quantity(it?.raw_quantity) ?? quantity(it?.quantity)
    const fulfilled =
      quantity(it?.detail?.raw_fulfilled_quantity) ?? quantity(it?.detail?.fulfilled_quantity)
    if (ordered === undefined || fulfilled === undefined) return "unknown"
    if (fulfilled < ordered) missing = true
  }
  return missing ? "missing" : "complete"
}

// Checked in this order on each fulfillment; the first one set wins (as in Medusa).
const STAMPS = [
  ["canceled_at", "canceled"],
  ["delivered_at", "delivered"],
  ["shipped_at", "shipped"],
  ["packed_at", "fulfilled"],
] as const

/**
 * The order's fulfillment_status as Medusa's order list computes it
 * (getLastFulfillmentStatus in @medusajs/core-flows, not exported), from
 * `fulfillments.*` and `items.*` read through query.graph.
 *
 * One deliberate difference: when the answer depends on item quantities that
 * can't be read, this returns null instead of guessing. Medusa skips such an
 * item and may say "fulfilled", which would make the admin drop a live order
 * from prep; null makes the admin load the order and decide on the real one.
 */
export function fulfillmentStatusOf(order: { fulfillments?: unknown; items?: unknown }): string | null {
  const fulfillments = Array.isArray(order.fulfillments) ? order.fulfillments : []
  const count = { canceled: 0, delivered: 0, shipped: 0, fulfilled: 0 }
  for (const f of fulfillments as Record<string, unknown>[]) {
    for (const [stamp, status] of STAMPS) {
      if (f?.[stamp]) {
        count[status] += 1
        break
      }
    }
  }
  const live = fulfillments.length - count.canceled

  const settle = (n: number, whole: string, partial: string): string | null => {
    if (n !== live) return partial
    const pieces = piecesState(order.items)
    if (pieces === "unknown") return null
    return pieces === "complete" ? whole : partial
  }

  if (count.delivered > 0) return settle(count.delivered, "delivered", "partially_delivered")
  if (count.shipped > 0) return settle(count.shipped, "shipped", "partially_shipped")
  if (count.fulfilled > 0) return settle(count.fulfilled, "fulfilled", "partially_fulfilled")
  if (count.canceled > 0 && count.canceled === fulfillments.length) return "canceled"
  return "not_fulfilled"
}

// What the admin's prep and planning rules read from metadata.
const SUMMARY_KEYS = ["dm_status", "delivery_method", "delivery_date", "replaced_by_order_id"] as const

export function toSummary(order: OrderLike, fulfillmentStatus: string | null | undefined): OrderSummary {
  const meta = order.metadata ?? {}
  const metadata: Record<string, unknown> = {}
  for (const key of SUMMARY_KEYS) {
    if (Object.prototype.hasOwnProperty.call(meta, key)) metadata[key] = meta[key]
  }
  return {
    id: order.id,
    created_at: toIso(order.created_at),
    status: order.status ?? null,
    ...(fulfillmentStatus !== undefined ? { fulfillment_status: fulfillmentStatus } : {}),
    metadata,
  }
}
