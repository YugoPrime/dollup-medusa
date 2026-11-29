/**
 * Hourly Rapido sweep (xx:15 UTC). Backs up the webhook: asks Rapido for the
 * state of every open Rapido order sent in the window and applies it (mark
 * delivered, paid, bank transfer: see src/modules/rapido/sync-plan.ts).
 *
 * Covers lost webhook events, orders created by hand in Rapido's dashboard and
 * a webhook payload shape we couldn't verify. Off until the 2 Nov catch-up is
 * applied (src/modules/rapido/sweep-switch.ts).
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { isSweepEnabled } from "../modules/rapido/sweep-switch"
import { runRapidoSync } from "../modules/rapido/sync-run"
import { sweepSince } from "../modules/rapido/sync-select"

export default async function rapidoSyncJob(
  container: MedusaContainer,
): Promise<void> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)

  if (!process.env.RAPIDO_API_KEY) {
    logger.warn("[rapido-sync] RAPIDO_API_KEY not set, skipping")
    return
  }

  try {
    if (!(await isSweepEnabled(container))) {
      logger.info("[rapido-sync] sweep is off until the catch-up is applied")
      return
    }

    const rows = await runRapidoSync(container, {
      since: sweepSince(new Date()),
      dryRun: false,
      onlyOpen: true,
    })
    const changed = rows.filter((r) => r.changes.length > 0).length
    const failed = rows.filter((r) => r.error)
    logger.info(
      `[rapido-sync] ${rows.length} checked, ${changed} changed, ${failed.length} errors`,
    )
    for (const r of failed) {
      logger.warn(`[rapido-sync] #${r.displayId} ${r.orderNumber}: ${r.error}`)
    }
  } catch (err) {
    logger.error(
      `[rapido-sync] run failed — ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

export const config = {
  name: "rapido-sync",
  schedule: "15 * * * *",
}
