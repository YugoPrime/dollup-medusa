import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { CHAT_MODULE } from "../../../../../../modules/chat"
import { withOrderDisplayIds } from "../../../../../../lib/inbound-email/order-display"

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const chat: any = req.scope.resolve(CHAT_MODULE)
  const body = (req.body ?? {}) as { order_id?: unknown }

  if (
    !("order_id" in body) || (body.order_id !== null && typeof body.order_id !== "string") ||
    (typeof body.order_id === "string" && !body.order_id.trim())
  ) {
    res.status(400).json({ error: "order_id must be a non-empty string or null" })
    return
  }
  const orderId = body.order_id as string | null

  const [message] = await chat.listMessages({ id: req.params.id }, { take: 1 })
  if (!message) {
    res.status(404).json({ error: "message not found" })
    return
  }
  if (!message.email_meta) {
    res.status(400).json({ error: "Only email messages can be moved" })
    return
  }

  if (orderId !== null) {
    const query: any = req.scope.resolve(ContainerRegistrationKeys.QUERY)
    const { data } = await query.graph({
      entity: "order",
      fields: ["id"],
      filters: { id: orderId },
    })
    if (!data?.length) {
      res.status(404).json({ error: "order not found" })
      return
    }
  }

  const updated = await chat.setMessageOrder(req.params.id, orderId)
  const [withDisplay] = await withOrderDisplayIds(req.scope, [updated])
  res.json({ message: withDisplay })
}
