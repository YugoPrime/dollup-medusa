import { createHash } from "node:crypto"
import type ChatModuleService from "../../modules/chat/service"
import type { EmailMeta, StoredAttachment } from "../../modules/chat/types"
import { classifySkip } from "./classify"
import { matchOrder, type OrderLookup } from "./match-order"
import { parseInboundEmail } from "./parse"
import { stripQuotedReply } from "./strip-quotes"

export type IngestDeps = {
  chat: ChatModuleService
  lookup: OrderLookup
  upload(body: Buffer, mime: string, key: string): Promise<{ url: string }>
  linkContactToCustomer(contactId: string, email: string): Promise<void>
  alert(a: { name: string; orderDisplayId: number | null; preview: string }): Promise<void>
  getOrderDisplayId(orderId: string): Promise<number | null>
  log?: (msg: string, err?: unknown) => void
}

export type IngestResult =
  | { status: "stored"; messageId: string; orderId: string | null; duplicate: boolean }
  | { status: "skipped"; reason: "auto_reply" | "bounce" | "unknown_sender" }

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
const FULL_TEXT_MAX = 100_000
const IMAGE_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif"])

const MAX_PAST_DAYS = 8
const DAY_MS = 24 * 60 * 60 * 1000

const sha256 = (v: string | Uint8Array) => createHash("sha256").update(v).digest("hex")

export async function processInboundEmail(
  deps: IngestDeps,
  raw: Buffer,
  envelope: { from: string | null; to: string | null },
): Promise<IngestResult> {
  const log = deps.log ?? (() => {})
  const parsed = await parseInboundEmail(raw)

  const skip = classifySkip(parsed, envelope.from)
  if (skip) return { status: "skipped", reason: skip }

  const fromAddress = (parsed.fromAddress ?? envelope.from ?? "").trim().toLowerCase()
  if (!fromAddress) return { status: "skipped", reason: "unknown_sender" }

  const match = await matchOrder(deps.lookup, {
    subject: parsed.subject,
    fromAddress,
    inReplyTo: parsed.inReplyTo,
    references: parsed.references,
  })
  if (match.kind === "unknown") return { status: "skipped", reason: "unknown_sender" }

  const orderId = match.kind === "order" ? match.orderId : null

  const now = new Date()
  const receivedAt =
    parsed.date && !Number.isNaN(parsed.date.getTime())
      ? new Date(
          Math.max(
            Math.min(parsed.date.getTime(), now.getTime()),
            now.getTime() - MAX_PAST_DAYS * DAY_MS,
          ),
        )
      : now

  const attachments: StoredAttachment[] = []
  const skipped: string[] = []
  const uploadKey = `email-${sha256(fromAddress).slice(0, 16)}`
  for (const att of parsed.attachments) {
    const name = att.filename || "attachment"
    const mime = (att.mimeType || "").toLowerCase()
    const isImage = IMAGE_MIMES.has(mime)
    const isPdf = mime === "application/pdf"
    if ((!isImage && !isPdf) || att.size > MAX_ATTACHMENT_BYTES) {
      skipped.push(name)
      continue
    }
    try {
      const { url } = await deps.upload(Buffer.from(att.content), mime, uploadKey)
      attachments.push({
        kind: isImage ? "image" : "document",
        url_r2: url,
        mime,
        size: att.size,
        filename: att.filename,
      })
    } catch (err) {
      log(`inbound-email: attachment upload failed (${name})`, err)
      skipped.push(name)
    }
  }

  const body = stripQuotedReply(parsed.text)
  const emailMeta: EmailMeta = {
    subject: parsed.subject,
    message_id: parsed.messageId,
    in_reply_to: parsed.inReplyTo,
    references: parsed.references,
    from_address: fromAddress,
    from_name: parsed.fromName,
    to: parsed.to,
    full_text: parsed.text.slice(0, FULL_TEXT_MAX),
    different_sender: match.kind === "order" ? match.differentSender : false,
    skipped_attachments: skipped,
    matched_by: match.kind === "order" ? match.by : "none",
  }

  const result = await deps.chat.ingestInboundEmail({
    fromAddress,
    fromName: parsed.fromName,
    externalId: parsed.messageId ?? `email:${sha256(raw)}`,
    body,
    orderId,
    emailMeta,
    attachments: attachments.length > 0 ? attachments : null,
    receivedAt,
  })

  if (!result.duplicate) {
    if (result.contact?.link_status !== "auto" && result.contact?.link_status !== "manual") {
      try {
        await deps.linkContactToCustomer(result.contact.id, fromAddress)
      } catch (err) {
        log("inbound-email: link contact to customer failed", err)
      }
    }
    try {
      let displayId: number | null = null
      if (orderId) {
        try {
          displayId = await deps.getOrderDisplayId(orderId)
        } catch (err) {
          log("inbound-email: order display id lookup failed", err)
        }
      }
      await deps.alert({
        name: result.contact?.display_name || parsed.fromName || fromAddress,
        orderDisplayId: displayId,
        preview: body.replace(/\s+/g, " ").trim().slice(0, 100),
      })
    } catch (err) {
      log("inbound-email: alert failed", err)
    }
  }

  return { status: "stored", messageId: result.message.id, orderId, duplicate: result.duplicate }
}
