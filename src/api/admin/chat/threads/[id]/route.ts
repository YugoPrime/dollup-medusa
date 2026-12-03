import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHAT_MODULE } from "../../../../../modules/chat"

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const chat: any = req.scope.resolve(CHAT_MODULE)
  const { id } = req.params
  const { unread_count, status } = req.body as {
    unread_count?: number
    status?: "open" | "snoozed" | "closed"
  }

  // Zeroing the count goes through markThreadRead so the email read state
  // stays consistent; any other value keeps the old direct patch.
  const markRead = unread_count === 0
  const patch: Record<string, any> = { id }
  if (unread_count !== undefined && !markRead) patch.unread_count = unread_count
  if (status !== undefined) patch.status = status

  let updated: any = null
  if (markRead) updated = await chat.markThreadRead(id)
  if (Object.keys(patch).length > 1) updated = await chat.updateThreads(patch as any)
  if (!updated) {
    const [current] = await chat.listThreads({ id })
    updated = current ?? null
  }
  res.json({ thread: updated })
}
