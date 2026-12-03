import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHAT_MODULE } from "../../../../../../../modules/chat"

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const chat: any = req.scope.resolve(CHAT_MODULE)
  const { updated } = await chat.markOrderEmailsRead(req.params.orderId)
  res.json({ updated })
}
