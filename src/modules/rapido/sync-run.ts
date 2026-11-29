/**
 * One Rapido sync pass: for each selected order, ask Rapido for its state and
 * either plan (dry run) or apply it. Sequential, so Rapido isn't hammered.
 * Used by the hourly job and by POST /admin/dollup/rapido/sync (catch-up).
 */
import type { MedusaContainer } from "@medusajs/framework/types"

import { applyRapidoSync } from "./apply-sync"
import { RapidoClient } from "./client"
import { loadOrderSnapshots, pickRapidoNumber } from "./find-orders"
import { planRapidoSync } from "./sync-plan"
import { findDuplicateNumbers, selectSyncOrders } from "./sync-select"

export type SyncReportRow = {
  orderId: string
  displayId: number
  orderNumber: string
  rapidoStatus: string
  codAmount: number
  changes: string[]
  error?: string
}

export type SyncRunOptions = {
  /** yyyy-mm-dd, Mauritius time: orders sent to Rapido on/after this day */
  since: string
  dryRun: boolean
  onlyOpen: boolean
  orderIds?: string[]
}

export async function runRapidoSync(
  scope: MedusaContainer,
  opts: SyncRunOptions,
): Promise<SyncReportRow[]> {
  // A year of orders: an order made long before it was sent (a pre-order,
  // #923) must still be found. Selection by send date happens in JS.
  const snapshots = await loadOrderSnapshots(scope, {})
  const picked = selectSyncOrders(snapshots, opts)
  const duplicates = findDuplicateNumbers(snapshots)
  const client = new RapidoClient()

  const rows: SyncReportRow[] = []
  for (const s of picked) {
    const orderNumber = pickRapidoNumber(s.metadata) as string
    const row: SyncReportRow = {
      orderId: s.id,
      displayId: s.displayId ?? 0,
      orderNumber,
      rapidoStatus: "",
      codAmount: 0,
      changes: [],
    }
    const twins = duplicates.get(orderNumber)
    if (twins) {
      const ids = twins.map((t) => `#${t.displayId ?? "?"}`).join(", ")
      row.error = `${orderNumber} is carried by ${twins.length} orders (${ids}): keep it on one`
      rows.push(row)
      continue
    }
    try {
      const state = await client.getOrder(orderNumber)
      row.rapidoStatus = state.status
      row.codAmount = state.codAmount
      if (state.externalOrderRef && state.externalOrderRef !== s.id) {
        row.error = `${orderNumber} belongs to order ${state.externalOrderRef} at Rapido`
      } else {
        const plan = opts.dryRun
          ? planRapidoSync(s, state, new Date())
          : await applyRapidoSync(scope, s, state)
        row.changes = plan.changes
      }
    } catch (err) {
      row.error = err instanceof Error ? err.message : String(err)
    }
    rows.push(row)
  }
  return rows
}
