import PostalMime from "postal-mime"
import * as cheerio from "cheerio"

export type ParsedInboundEmail = {
  messageId: string | null
  inReplyTo: string | null
  references: string[]
  subject: string | null
  fromAddress: string | null
  fromName: string | null
  to: string[]
  date: Date | null
  text: string
  headers: Record<string, string>
  attachments: Array<{
    filename: string | null
    mimeType: string
    content: Uint8Array
    size: number
  }>
}

export class UnparseableEmailError extends Error {
  constructor(message = "Unparseable email", options?: { cause?: unknown }) {
    super(message)
    this.name = "UnparseableEmailError"
    if (options?.cause !== undefined) {
      ;(this as { cause?: unknown }).cause = options.cause
    }
  }
}

type AddressLike = {
  address?: string
  name?: string
  group?: Array<{ address?: string; name?: string }>
}

function flattenAddresses(list: AddressLike[] | undefined): string[] {
  const out: string[] = []
  for (const a of list ?? []) {
    if (a.group) {
      for (const g of a.group) if (g.address) out.push(g.address.toLowerCase())
    } else if (a.address) {
      out.push(a.address.toLowerCase())
    }
  }
  return out
}

const BLOCK_DOUBLE = "p, h1, h2, h3, h4, h5, h6, blockquote, table, ul, ol, pre"
const BLOCK_SINGLE = "div, li, tr"

export function htmlToText(html: string): string {
  const $ = cheerio.load(html)
  $("head, style, script, noscript, title").remove()
  $("br").replaceWith("\n")
  $("td, th").each((_, el) => {
    $(el).append(" ")
  })
  $(BLOCK_DOUBLE).each((_, el) => {
    $(el).prepend("\n\n").append("\n\n")
  })
  $(BLOCK_SINGLE).each((_, el) => {
    $(el).prepend("\n").append("\n")
  })
  return $.root()
    .text()
    .replace(/ /g, " ")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

export async function parseInboundEmail(
  raw: Uint8Array
): Promise<ParsedInboundEmail> {
  let email: Awaited<ReturnType<typeof PostalMime.parse>>
  try {
    email = await PostalMime.parse(raw)
  } catch (cause) {
    throw new UnparseableEmailError("Unparseable email", { cause })
  }

  if (!email.headers || email.headers.length === 0) {
    throw new UnparseableEmailError("No headers found")
  }

  const headers: Record<string, string> = {}
  for (const h of email.headers ?? []) {
    if (!(h.key in headers)) headers[h.key] = h.value
  }

  const plain = (email.text ?? "").replace(/\r\n?/g, "\n").trim()
  const text = plain !== "" ? plain : email.html ? htmlToText(email.html) : ""

  let date: Date | null = null
  if (email.date) {
    const d = new Date(email.date)
    if (!Number.isNaN(d.getTime())) date = d
  }

  const from = email.from as AddressLike | undefined

  return {
    messageId: email.messageId?.trim() || null,
    inReplyTo: email.inReplyTo?.trim() || null,
    references: (email.references ?? "").split(/\s+/).filter(Boolean),
    subject: email.subject ?? null,
    fromAddress: from?.address ? from.address.toLowerCase() : null,
    fromName: from?.name ? from.name : null,
    to: flattenAddresses(email.to as AddressLike[] | undefined),
    date,
    text,
    headers,
    attachments: (email.attachments ?? []).map((a) => {
      const content =
        typeof a.content === "string"
          ? new TextEncoder().encode(a.content)
          : new Uint8Array(a.content)
      return {
        filename: a.filename ?? null,
        mimeType: a.mimeType,
        content,
        size: content.byteLength,
      }
    }),
  }
}
