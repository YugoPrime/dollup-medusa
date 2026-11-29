/**
 * Which orders a Rapido sync run looks at. Pure.
 *
 * - Orders sent to Rapido on/after `since` (Mauritius date). The send date is
 *   rapido_dispatched_at, else the creation date; orders linked by hand
 *   (rapido_manual, e.g. #923) are always in.
 * - onlyOpen (the hourly sweep) skips orders whose DELIVERED was already
 *   processed (rapido_delivered_at) and returned/cancelled ones. A DELIVERED
 *   status stored without rapido_delivered_at (the old webhook only stored the
 *   label) is still open.
 */
import { addDaysToMauritiusDate, mauritiusToday } from "../../lib/mauritius-date"
import { pickRapidoNumber } from "./find-orders"
import { RULE_START, type OrderSnapshot } from "./sync-plan"

const FINAL_STATUSES = new Set(["RETURNED", "CANCELLED", "CANCELED"])
const SWEEP_DAYS = 90

export type SyncSelection = {
  /** yyyy-mm-dd, Mauritius time */
  since: string
  onlyOpen: boolean
  orderIds?: string[]
}

function sentAtMs(s: OrderSnapshot): number {
  const dispatched = s.metadata.rapido_dispatched_at
  const ms = typeof dispatched === "string" ? Date.parse(dispatched) : NaN
  return Number.isFinite(ms) ? ms : Date.parse(s.createdAt)
}

export function selectSyncOrders(
  snapshots: OrderSnapshot[],
  sel: SyncSelection,
): OrderSnapshot[] {
  const sinceMs = Date.parse(`${sel.since}T00:00:00+04:00`)
  const only = sel.orderIds ? new Set(sel.orderIds) : null

  return snapshots.filter((s) => {
    if (only && !only.has(s.id)) return false
    if (!pickRapidoNumber(s.metadata)) return false
    if (s.metadata.rapido_manual !== true && !(sentAtMs(s) >= sinceMs)) {
      return false
    }
    if (sel.onlyOpen) {
      if (s.metadata.rapido_delivered_at) return false
      const status = s.metadata.rapido_status
      if (typeof status === "string" && FINAL_STATUSES.has(status.toUpperCase())) {
        return false
      }
    }
    return true
  })
}

/**
 * RPD numbers carried by 2+ orders (a hand-linked duplicate). Syncing both
 * would mark both delivered and paid; they are reported instead, as the
 * settlement planner does.
 */
export function findDuplicateNumbers(
  snapshots: OrderSnapshot[],
): Map<string, OrderSnapshot[]> {
  const byNumber = new Map<string, OrderSnapshot[]>()
  for (const s of snapshots) {
    const n = pickRapidoNumber(s.metadata)
    if (n) byNumber.set(n, [...(byNumber.get(n) ?? []), s])
  }
  return new Map([...byNumber].filter(([, list]) => list.length > 1))
}

/** The sweep's window start: 90 days back, never before the 2 Nov rule start. */
export function sweepSince(now: Date): string {
  const back = addDaysToMauritiusDate(mauritiusToday(now), -SWEEP_DAYS)
  return back > RULE_START ? back : RULE_START
}
