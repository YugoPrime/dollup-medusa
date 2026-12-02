import type { ParsedInboundEmail } from "./parse"

const SYSTEM_SENDER = /^(mailer-daemon|postmaster)$/i
const AUTO_PRECEDENCE = new Set(["bulk", "junk", "auto_reply"])

function localPart(address: string | null | undefined): string {
  if (!address) return ""
  const trimmed = address.trim().replace(/^<|>$/g, "")
  const at = trimmed.lastIndexOf("@")
  return at === -1 ? trimmed : trimmed.slice(0, at)
}

export function classifySkip(
  parsed: ParsedInboundEmail,
  envelopeFrom: string | null
): "auto_reply" | "bounce" | null {
  const h = parsed.headers
  const contentType = (h["content-type"] ?? "").toLowerCase()

  // Bounces first: they usually also carry Auto-Submitted.
  if (
    SYSTEM_SENDER.test(localPart(envelopeFrom)) ||
    SYSTEM_SENDER.test(localPart(parsed.fromAddress)) ||
    contentType.startsWith("multipart/report")
  ) {
    return "bounce"
  }

  const autoSubmitted = h["auto-submitted"]?.split(";")[0].trim().toLowerCase()
  if (autoSubmitted && autoSubmitted !== "no") return "auto_reply"

  const precedence = h["precedence"]?.trim().toLowerCase()
  if (precedence && AUTO_PRECEDENCE.has(precedence)) return "auto_reply"

  // X-Auto-Response-Suppress is set by Exchange on ordinary human mail: not a signal.
  if ("x-autoreply" in h || "x-autorespond" in h) return "auto_reply"

  return null
}
