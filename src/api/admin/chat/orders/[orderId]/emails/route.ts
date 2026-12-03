import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHAT_MODULE } from "../../../../../../modules/chat"
import { withOrderDisplayIds } from "../../../../../../lib/inbound-email/order-display"

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const chat: any = req.scope.resolve(CHAT_MODULE)
  const { thread, contact, messages } = await chat.listOrderEmails(req.params.orderId)
  res.json({
    thread: thread ?? null,
    contact: contact ?? null,
    messages: await withOrderDisplayIds(req.scope, messages ?? []),
  })
}
