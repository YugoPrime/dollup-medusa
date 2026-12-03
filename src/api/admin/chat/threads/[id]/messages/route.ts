import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Resend } from "resend"
import { CHAT_MODULE } from "../../../../../../modules/chat"
import { withOrderDisplayIds } from "../../../../../../lib/inbound-email/order-display"
import { sendEmailReply } from "../../../../../../lib/inbound-email/send-reply"

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const chat: any = req.scope.resolve(CHAT_MODULE)
  const { id } = req.params
  const { limit = 200 } = req.query as Record<string, any>

  const messages = await chat.listMessages(
    { thread_id: id },
    { take: Number(limit), order: { created_at: "ASC" } }
  )
  res.json({ messages: await withOrderDisplayIds(req.scope, messages) })
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const chat: any = req.scope.resolve(CHAT_MODULE)
  const { id } = req.params
  const body = (req.body ?? {}) as {
    text?: string
    tag?: "HUMAN_AGENT" | null
    attachments?: Array<{ url_r2: string; mime: string; size?: number }>
    order_id?: string | null
  }

  const text = (body.text ?? "").toString()
  const hasText = text.trim().length > 0
  const hasAttachments =
    Array.isArray(body.attachments) && body.attachments.length > 0

  if (!hasText && !hasAttachments) {
    res.status(400).json({ error: "Must include text or attachments" })
    return
  }
  if (hasAttachments && body.attachments!.length > 5) {
    res.status(400).json({ error: "Max 5 attachments per send" })
    return
  }

  // Resolve channel from the thread first: the text limit depends on it, and
  // routing per-channel keeps the API surface stable across channels.
  const [thread] = await chat.listThreads({ id })
  if (!thread) {
    res.status(404).json({ error: "thread not found" })
    return
  }

  const maxText = thread.channel === "email" ? 5000 : 2000
  if (hasText && text.length > maxText) {
    res.status(400).json({ error: `Text exceeds ${maxText} chars` })
    return
  }

  if (thread.channel === "email") {
    if (hasAttachments) {
      const base = (process.env.R2_PUBLIC_URL ?? "").replace(/\/+$/, "")
      if (!base) {
        res.status(400).json({ error: "Attachments are not configured" })
        return
      }
      const bad = body.attachments!.some(
        (a) => typeof a?.url_r2 !== "string" || !a.url_r2.startsWith(`${base}/`)
      )
      if (bad) {
        res.status(400).json({ error: "Invalid attachment URL" })
        return
      }
    }
    const apiKey = process.env.RESEND_API_KEY
    const out = await sendEmailReply(
      { chat, resend: apiKey ? new Resend(apiKey) : null },
      {
        threadId: id,
        orderId: body.order_id ? String(body.order_id) : null,
        text,
        attachments: hasAttachments ? body.attachments! : [],
        senderUserId: (req as any).auth?.actor_id ?? null,
      }
    )
    res.json({ messages: [out.message], thread: out.thread, message: out.message })
    return
  }

  if (thread.channel !== "messenger") {
    res.status(501).json({
      error: `Outbound not yet implemented for ${thread.channel}`,
    })
    return
  }

  const userId = (req as any).auth?.actor_id ?? null

  try {
    const messages: any[] = []
    let updatedThread: any = thread
    if (hasText) {
      const out = await chat.sendOutboundMessenger({
        threadId: id,
        text,
        senderUserId: userId,
        tag: body.tag ?? null,
      })
      messages.push(out.message)
      updatedThread = out.thread
    }
    if (hasAttachments) {
      for (const a of body.attachments!) {
        const out = await chat.sendOutboundMessengerImage({
          threadId: id,
          attachment: a,
          senderUserId: userId,
          tag: body.tag ?? null,
        })
        messages.push(out.message)
        updatedThread = out.thread
      }
    }
    res.json({
      messages,
      thread: updatedThread,
      message: messages[messages.length - 1],
    })
  } catch (err) {
    const msg = (err as Error).message
    if (/Thread not found/.test(msg)) {
      res.status(404).json({ error: msg })
      return
    }
    if (/Outside 24h/.test(msg) || /Invalid attachment/.test(msg)) {
      res.status(400).json({ error: msg })
      return
    }
    res.status(400).json({ error: msg })
  }
}
