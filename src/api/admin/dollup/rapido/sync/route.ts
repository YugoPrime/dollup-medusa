import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { enableSweep } from "../../../../../modules/rapido/sweep-switch"
import { parseSyncRequest } from "../../../../../modules/rapido/sync-request"
import { runRapidoSync } from "../../../../../modules/rapido/sync-run"

/**
 * POST /admin/dollup/rapido/sync
 * body { since: "yyyy-mm-dd", dryRun: boolean, orderIds?: string[], enableSweep?: boolean }
 *
 * The 2 Nov catch-up. dryRun: true lists, per Rapido order sent since
 * `since`, what Rapido says and what would change; nothing is written.
 * dryRun: false applies it (optionally only to `orderIds`, the ones a dry run
 * listed). enableSweep: true then turns the hourly sweep on.
 * Finished orders are included (onlyOpen false): the catch-up also switches
 * staff-default Cash on delivered orders.
 */
export const POST = async (
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
) => {
  const parsed = parseSyncRequest(req.body)
  if ("error" in parsed) {
    res.status(400).json({ message: parsed.error })
    return
  }

  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER)
  try {
    const rows = await runRapidoSync(req.scope, {
      since: parsed.since,
      dryRun: parsed.dryRun,
      onlyOpen: false,
      orderIds: parsed.orderIds,
    })
    if (parsed.enableSweep) {
      await enableSweep(req.scope, new Date())
      logger.info("[rapido-sync] sweep turned on")
    }
    logger.info(
      `[rapido-sync] catch-up ${parsed.dryRun ? "dry run" : "APPLIED"} since ${parsed.since}: ${rows.length} orders`,
    )
    res.json({ rows, sweepEnabled: parsed.enableSweep })
  } catch (err) {
    res.status(500).json({
      message: err instanceof Error ? err.message : String(err),
    })
  }
}
