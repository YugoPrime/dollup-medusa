/**
 * Write a planned settlement statement to its orders. Each order is re-read
 * and re-planned inside the per-order lock (the webhook or the sweep may be
 * touching it), skipped when it already carries this statement, paid first
 * when it isn't paid yet, then its metadata patch is merged. Prepaid orders
 * from the note get the fee-only record and are never paid or changed.
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

import { payCodAmount } from "./apply-sync"
import { loadOrderSnapshots } from "./find-orders"
import { withOrderLock } from "./order-lock"
import {
  planSettlement,
  prepaidPatch,
  settlementPatch,
  type RapidoStatement,
  type SettlementPlan,
} from "./settlement-plan"

export async function applySettlement(
  scope: MedusaContainer,
  statement: RapidoStatement,
  plan: SettlementPlan,
): Promise<{ applied: number; errors: string[] }> {
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER)
  const orderModule = scope.resolve(Modules.ORDER)
  let applied = 0
  const errors: string[] = []

  for (const planned of plan.lines) {
    if (!planned.orderId || planned.applied) continue
    const orderId = planned.orderId
    const statementLine = statement.lines.find(
      (l) => l.orderNumber === planned.orderNumber,
    )
    if (!statementLine) continue

    await withOrderLock(orderId, async () => {
      const [fresh] = await loadOrderSnapshots(scope, { ids: [orderId] })
      if (!fresh) {
        errors.push(`${planned.orderNumber}: order not found or canceled`)
        return
      }
      const line = planSettlement({ ...statement, lines: [statementLine] }, [fresh]).lines[0]
      if (!line?.orderId) {
        errors.push(`${planned.orderNumber}: no longer linked to this order`)
        return
      }
      if (line.applied) return

      const patch = settlementPatch(statement, line)
      if (line.markPaid && line.cod > 0) {
        try {
          // Never more than what's outstanding: 0 when already fully paid.
          await payCodAmount(scope, fresh.id, line.cod)
          patch.sale_type = "paid"
          patch.rapido_payment_error = ""
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          patch.rapido_payment_error = message
          errors.push(`#${fresh.displayId ?? "?"}: payment failed: ${message}`)
          logger.error(
            `[rapido/settlement] order ${fresh.id}: recording Rs ${line.cod} failed — ${message}`,
          )
        }
      }

      await orderModule.updateOrders(fresh.id, { metadata: patch })
      applied++
    })
  }

  for (const planned of plan.prepaidLines) {
    if (!planned.orderId || planned.applied) continue
    const orderId = planned.orderId
    await withOrderLock(orderId, async () => {
      const [fresh] = await loadOrderSnapshots(scope, { ids: [orderId] })
      if (!fresh) {
        errors.push(`${planned.orderNumber}: order not found or canceled`)
        return
      }
      const line = planSettlement(
        { ...statement, lines: [], prepaidOrderNumbers: [planned.orderNumber] },
        [fresh],
      ).prepaidLines[0]
      if (!line?.orderId) {
        errors.push(`${planned.orderNumber}: no longer linked to this order`)
        return
      }
      if (line.applied) return
      await orderModule.updateOrders(fresh.id, { metadata: prepaidPatch(statement) })
      applied++
    })
  }

  logger.info(
    `[rapido/settlement] ${statement.statementNo} via ${statement.via}: applied ${applied}, not found ${plan.notFound.length}, prepaid ${plan.prepaidLines.length}, errors ${errors.length}`,
  )
  return { applied, errors }
}
