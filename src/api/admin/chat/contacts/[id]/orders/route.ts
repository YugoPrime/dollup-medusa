import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { CHAT_MODULE } from "../../../../../../modules/chat"
import { escapeLike } from "../../../../../../lib/inbound-email/match-order"

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const chat: any = req.scope.resolve(CHAT_MODULE)
  const [contact] = await chat.listContacts({ id: req.params.id }, { take: 1 })
  if (!contact) {
    res.status(404).json({ error: "contact not found" })
    return
  }
  if (contact.channel !== "email" || !contact.external_id) {
    res.json({ orders: [] })
    return
  }
  const query: any = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "order",
    fields: ["id", "display_id", "created_at", "status", "total"],
    filters: { email: { $ilike: escapeLike(String(contact.external_id)) } },
    pagination: { order: { created_at: "DESC" }, take: 10 },
  })
  res.json({ orders: data ?? [] })
}
