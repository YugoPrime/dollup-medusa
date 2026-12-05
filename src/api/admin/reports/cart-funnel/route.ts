import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { getCartFunnel, parseFromDay } from "../../../../lib/cart-funnel"
import type { PgRaw } from "../../../../lib/loyalty-maintenance"
import { addDaysToMauritiusDate, mauritiusToday } from "../../../../lib/mauritius-date"

/**
 * GET /admin/reports/cart-funnel?from=YYYY-MM-DD
 *
 * Read-only: website carts with something in the bag, and how many became an
 * order, per Mauritius day from `from` (default: 120 days back), plus how many
 * carts each product went into. For dollup-admin /reports/traffic.
 */
export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const today = mauritiusToday()
  const raw = (req.query as Record<string, unknown> | undefined)?.from
  const from = raw === undefined ? addDaysToMauritiusDate(today, -120) : parseFromDay(raw, today)
  if (!from) {
    res.status(400).json({ message: "from must be a day like 2026-09-01, not in the future" })
    return
  }
  const pg = req.scope.resolve<PgRaw>(ContainerRegistrationKeys.PG_CONNECTION)
  const funnel = await getCartFunnel(pg, from)
  res.json({ funnel })
}
