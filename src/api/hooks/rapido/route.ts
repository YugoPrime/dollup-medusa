import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { applyRapidoSync } from "../../../modules/rapido/apply-sync"
import { RapidoClient } from "../../../modules/rapido/client"
import { loadOrderSnapshots } from "../../../modules/rapido/find-orders"
import { isSweepEnabled } from "../../../modules/rapido/sweep-switch"
import { verifyRapidoSignature } from "../../../modules/rapido/verify-rapido-signature"
import { readWebhookEvent, webhookTarget } from "../../../modules/rapido/webhook-event"

/**
 * POST /hooks/rapido: Rapido's signed status events.
 *
 * The event only tells us WHICH order changed. Its state is read back from
 * Rapido (GET /orders/{n}), because the shape of a real event was never
 * verified, then applied like the hourly sweep does (src/modules/rapido).
 *
 * Every event is logged without customer data. Anything we can't act on is
 * answered 200 "ignored" (so Rapido doesn't retry forever) and logged with its
 * top-level keys, so a new payload shape shows up in the logs. A failure while
 * applying answers 500, so Rapido retries.
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER)
  const rawBody = req.body as Buffer
  const signature = req.headers["x-rapido-signature"] as string | undefined
  const secret = process.env.RAPIDO_WEBHOOK_SECRET || ""

  if (!verifyRapidoSignature(rawBody, signature, secret)) {
    res.status(401).send("bad signature")
    return
  }

  let body: unknown
  try {
    body = JSON.parse(rawBody.toString("utf8"))
  } catch {
    res.status(400).send("invalid json")
    return
  }

  const event = readWebhookEvent(body)
  logger.info(
    `[hooks/rapido] type=${event.type ?? "-"} number=${event.orderNumber ?? "-"} ref=${event.externalOrderRef ?? "-"} status=${event.status ?? "-"} cod=${event.codStatus ?? "-"}`,
  )

  const ignore = (reason: string) => {
    const keys =
      body && typeof body === "object" ? Object.keys(body as object).join(",") : typeof body
    logger.warn(`[hooks/rapido] ignored: ${reason} (keys: ${keys})`)
    res.status(200).send("ignored")
  }

  if (!event.externalOrderRef && !event.orderNumber) {
    ignore("no order reference")
    return
  }

  try {
    let [order] = event.externalOrderRef
      ? await loadOrderSnapshots(req.scope, { ids: [event.externalOrderRef] })
      : []
    if (!order && event.orderNumber) {
      const carriers = await loadOrderSnapshots(req.scope, {
        rapidoNumbers: [event.orderNumber],
      })
      if (carriers.length > 1) {
        ignore(`${event.orderNumber} is carried by ${carriers.length} orders`)
        return
      }
      order = carriers[0]
    }

    const target = webhookTarget(event, order)
    if ("ignore" in target || !order) {
      ignore("ignore" in target ? target.ignore : "no Doll Up order for this event")
      return
    }

    const state = await new RapidoClient().getOrder(target.orderNumber)
    if (state.externalOrderRef && state.externalOrderRef !== order.id) {
      ignore(`${target.orderNumber} belongs to another order at Rapido`)
      return
    }
    // Until Rahvi approves the 2 Nov catch-up (which turns the sweep on),
    // events only store Rapido's status: the catch-up's dry run lists every
    // change first (spec section 4).
    const statusOnly = !(await isSweepEnabled(req.scope))
    await applyRapidoSync(req.scope, order, state, { statusOnly })
  } catch (err) {
    logger.error(
      `[hooks/rapido] failed to apply event — ${err instanceof Error ? err.message : String(err)}`,
    )
    res.status(500).send("apply failed")
    return
  }

  res.status(200).send("ok")
}
