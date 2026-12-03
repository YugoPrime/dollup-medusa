import type { EmailMeta, StoredAttachment } from "../../modules/chat/types"

type SendPayload = Record<string, any>
export type ResendLike = {
  emails: {
    send(p: any): Promise<{ data: { id: string } | null; error: { message: string } | null }>
  }
}

const SIGN_OFF = "Doll Up Boutique"
const MESSAGE_ID = /^<[^<>\s]+>$/
const MAX_TAIL_REFS = 15

// Customer-controlled: strip CR/LF and other C0 controls (except tab) so a
// decoded subject can never inject headers.
const cleanSubject = (s: string | null | undefined): string =>
  (s ?? "").replace(/[\u0000-\u0008\u000A-\u001F\u007F]+/g, " ").trim()

function capReferences(refs: string[]): string[] {
  const uniq = refs.filter((r, i) => refs.indexOf(r) === i)
  if (uniq.length <= MAX_TAIL_REFS + 1) return uniq
  return [uniq[0], ...uniq.slice(-MAX_TAIL_REFS)]
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

export function buildReplyEmail(input: {
  from: string
  replyTo: string
  to: string
  gmailCopy: string | null
  lastInbound: { subject: string | null; messageId: string | null; references: string[] } | null
  text: string
  attachments: Array<{ url: string; filename: string }>
}): {
  from: string
  to: string[]
  bcc?: string[]
  replyTo: string
  subject: string
  text: string
  html: string
  headers?: Record<string, string>
  attachments?: Array<{ path: string; filename: string }>
} {
  const rawSubject = cleanSubject(input.lastInbound?.subject)
  const subject = rawSubject
    ? /^\s*re\s*:/i.test(rawSubject)
      ? rawSubject
      : `Re: ${rawSubject}`
    : `Re: ${SIGN_OFF}`

  const out: ReturnType<typeof buildReplyEmail> = {
    from: input.from,
    to: [input.to],
    replyTo: input.replyTo,
    subject,
    text: `${input.text}\n\n${SIGN_OFF}`,
    html: `<div>${escapeHtml(input.text).replace(/\r?\n/g, "<br>")}<br><br>${SIGN_OFF}</div>`,
  }

  const gmail = input.gmailCopy?.trim() || ""
  const fromAddr = (input.from.match(/<([^>]+)>/)?.[1] ?? input.from).trim().toLowerCase()
  if (
    gmail &&
    gmail.toLowerCase() !== fromAddr &&
    gmail.toLowerCase() !== input.replyTo.trim().toLowerCase()
  ) {
    out.bcc = [gmail]
  }

  const mid = input.lastInbound?.messageId
  if (mid && MESSAGE_ID.test(mid)) {
    const refs = capReferences(
      (input.lastInbound!.references ?? []).filter((r) => MESSAGE_ID.test(r) && r !== mid)
    )
    out.headers = {
      "In-Reply-To": mid,
      References: [...refs, mid].join(" "),
    }
  }

  if (input.attachments.length) {
    out.attachments = input.attachments.map((a) => ({ path: a.url, filename: a.filename }))
  }
  return out
}

function basename(url: string): string | null {
  let raw: string | null
  try {
    raw = new URL(url).pathname.split("/").filter(Boolean).pop() ?? null
  } catch {
    raw = url.split("?")[0].split("/").filter(Boolean).pop() ?? null
  }
  if (!raw) return null
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

const newestFirst = (a: any, b: any) => {
  const ta = new Date(a.created_at).getTime()
  const tb = new Date(b.created_at).getTime()
  if (ta !== tb) return tb - ta
  return String(b.id).localeCompare(String(a.id))
}

export async function sendEmailReply(
  deps: { chat: any; resend: ResendLike | null },
  input: {
    threadId: string
    orderId: string | null
    text: string
    attachments: Array<{ url_r2: string; mime: string; size?: number }>
    senderUserId: string | null
  }
): Promise<{ message: any; thread: any }> {
  const { chat, resend } = deps
  const [thread] = await chat.listThreads({ id: input.threadId })
  if (!thread) throw new Error(`Thread not found: ${input.threadId}`)
  const [contact] = await chat.listContacts({ id: thread.contact_id })
  const toAddress: string = contact?.external_id ?? ""

  const inbound: any[] = (
    await chat.listMessages(
      { thread_id: input.threadId, direction: "inbound" },
      { order: { created_at: "DESC" }, take: 50 }
    )
  ).sort(newestFirst)
  const targetOrder = input.orderId ?? inbound[0]?.order_id ?? null
  const last =
    (targetOrder ? inbound.find((m) => m.order_id === targetOrder) : undefined) ?? inbound[0] ?? null
  const orderId = input.orderId ?? targetOrder

  const fromEmail = process.env.RESEND_FROM_EMAIL
  const fromName = process.env.RESEND_FROM_NAME ?? "Doll Up Team"
  const replyTo = process.env.RESEND_REPLY_TO ?? fromEmail ?? ""
  const stored: StoredAttachment[] = input.attachments.map((a) => ({
    kind: "image",
    url_r2: a.url_r2,
    mime: a.mime,
    size: a.size ?? 0,
    filename: basename(a.url_r2),
  }))

  const record = (
    status: "sent" | "failed",
    error: string | null,
    externalId: string | null,
    built: { subject: string; headers?: Record<string, string> } | null
  ) => {
    const emailMeta: EmailMeta = {
      subject: built?.subject ?? null,
      message_id: null,
      in_reply_to: built?.headers?.["In-Reply-To"] ?? null,
      references: built?.headers?.References ? built.headers.References.split(" ") : [],
      from_address: fromEmail ?? null,
      from_name: fromName,
      to: [toAddress],
      full_text: input.text,
      different_sender: false,
      skipped_attachments: [],
      matched_by: null,
    }
    return chat.recordOutboundEmail({
      threadId: input.threadId,
      orderId,
      body: input.text,
      attachments: stored.length ? stored : null,
      emailMeta,
      externalId,
      status,
      error,
      senderUserId: input.senderUserId,
    })
  }

  if (!resend || !fromEmail) {
    return record("failed", "Email sending is not configured", null, null)
  }
  if (!toAddress.trim()) {
    return record("failed", "No customer address", null, null)
  }

  const built = buildReplyEmail({
    from: `${fromName} <${fromEmail}>`,
    replyTo,
    to: toAddress,
    gmailCopy: process.env.INBOUND_EMAIL_GMAIL_COPY ?? null,
    lastInbound: last
      ? {
          subject: last.email_meta?.subject ?? null,
          messageId: last.email_meta?.message_id ?? null,
          references: last.email_meta?.references ?? [],
        }
      : null,
    text: input.text,
    attachments: stored.map((a) => ({ url: a.url_r2, filename: a.filename ?? "photo" })),
  })

  try {
    const res = await resend.emails.send(built as SendPayload)
    if (res.error || !res.data) {
      return record("failed", res.error?.message ?? "Resend returned no id", null, built)
    }
    return record("sent", null, `resend:${res.data.id}`, built)
  } catch (err) {
    return record("failed", (err as Error).message || "Send failed", null, built)
  }
}
