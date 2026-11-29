import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { applySettlement } from "../../../../../modules/rapido/apply-settlement"
import { loadOrderSnapshots } from "../../../../../modules/rapido/find-orders"
import {
  groupSettlements,
  hasPendingWrites,
  planSettlement,
  validateStatement,
} from "../../../../../modules/rapido/settlement-plan"

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * POST /admin/dollup/rapido/settlements
 * body { statement: RapidoStatement, apply: boolean }
 *
 * Preview (apply false) or apply a parsed Rapido Statement. Orders are found
 * by RPD number. Applying an already-applied statement writes nothing.
 * Returns { plan, applied, errors }.
 */
export const POST = async (
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
) => {
  const body = (req.body ?? {}) as { statement?: unknown; apply?: unknown }
  const statement = validateStatement(body.statement)
  if ("error" in statement) {
    res.status(400).json({ message: statement.error })
    return
  }
  if (typeof body.apply !== "boolean") {
    res.status(400).json({ message: "apply must be true or false" })
    return
  }

  try {
    const numbers = [
      ...statement.lines.map((l) => l.orderNumber),
      ...statement.prepaidOrderNumbers,
    ]
    const orders = await loadOrderSnapshots(req.scope, { rapidoNumbers: numbers })
    const plan = planSettlement(statement, orders)

    let applied = 0
    let errors: string[] = []
    // Per line: a part-failed apply, a payment that failed, an RPD linked
    // after the first upload, or a prepaid order recorded only since prepaid
    // records exist is applied on re-upload; applied lines are skipped.
    if (body.apply && hasPendingWrites(plan)) {
      ;({ applied, errors } = await applySettlement(req.scope, statement, plan))
    }
    res.json({ plan, applied, errors })
  } catch (err) {
    res.status(500).json({
      message: err instanceof Error ? err.message : String(err),
    })
  }
}

/**
 * GET /admin/dollup/rapido/settlements
 * Settlements recorded on orders of the last year, newest first.
 */
export const GET = async (
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
) => {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "order",
    fields: ["id", "display_id", "metadata"],
    filters: {
      created_at: { $gte: new Date(Date.now() - 365 * DAY_MS).toISOString() },
    },
  })
  const rows = ((data ?? []) as unknown as ({
    id: string
    display_id?: number | null
    metadata?: Record<string, unknown> | null
  } | null)[]).filter((r): r is NonNullable<typeof r> => !!r)
  res.json({ settlements: groupSettlements(rows) })
}
