import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHAT_MODULE } from "../../../../modules/chat"

const MAX_IDS = 100

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const raw = (req.query as Record<string, any>).ids
  const ids = [
    ...new Set(
      String(Array.isArray(raw) ? raw.join(",") : raw ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ]
  if (ids.length > MAX_IDS) {
    res.status(400).json({ error: `At most ${MAX_IDS} ids` })
    return
  }
  if (!ids.length) {
    res.json({ summary: {} })
    return
  }
  const chat: any = req.scope.resolve(CHAT_MODULE)
  res.json({ summary: await chat.countUnreadByOrder(ids) })
}
