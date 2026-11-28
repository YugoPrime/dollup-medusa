/**
 * Read a Rapido webhook body without trusting its shape.
 *
 * The shape of a real ORDER_STATUS_CHANGED event was never verified (until
 * 28 Nov 2026 every event was refused by a wrong secret). Fields may be
 * top-level or under `data`; we accept both. The handler re-reads the order
 * from Rapido's API anyway, so this only has to find which order it is about.
 */
import { pickRapidoNumber } from "./find-orders"
import type { OrderSnapshot } from "./sync-plan"

export type RapidoWebhookEvent = {
  type: string | null
  orderNumber: string | null
  externalOrderRef: string | null
  status: string | null
  codStatus: string | null
}

function str(v: unknown): string | null {
  if (typeof v !== "string") return null
  const t = v.trim()
  return t ? t : null
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v)
}

export function readWebhookEvent(body: unknown): RapidoWebhookEvent {
  const top = isRecord(body) ? body : {}
  const data = isRecord(top.data) ? top.data : {}
  const pick = (key: string) => str(top[key]) ?? str(data[key])
  return {
    type: str(top.event) ?? str(top.type) ?? str(top.eventType),
    orderNumber: pick("orderNumber"),
    externalOrderRef: pick("externalOrderRef"),
    status: pick("status"),
    codStatus: pick("codStatus"),
  }
}

/**
 * Which Rapido order to read back for this event, or why to ignore it.
 *
 * Rapido keys re-sends on our order id, so an old Rapido order (e.g. #923's
 * RETURNED RPD-2026-006711) can still point at an order that now carries a
 * new number. Its events must not overwrite the new order's state.
 */
export function webhookTarget(
  event: RapidoWebhookEvent,
  order: OrderSnapshot | undefined,
): { orderNumber: string } | { ignore: string } {
  if (!order) return { ignore: "no Doll Up order for this event" }
  const carried = pickRapidoNumber(order.metadata)
  if (!carried) return { ignore: "the order carries no Rapido number" }
  if (event.orderNumber && event.orderNumber !== carried) {
    return {
      ignore: `event is for ${event.orderNumber}, the order carries ${carried}`,
    }
  }
  return { orderNumber: carried }
}
