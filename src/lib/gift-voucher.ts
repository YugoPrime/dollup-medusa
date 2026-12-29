import { randomBytes, randomInt } from "crypto"

/**
 * Gift voucher rules, kept free of Medusa so they are cheap to test.
 * A voucher is money already received: it pays for an order (like a deposit),
 * it never discounts one. See docs/superpowers/specs/2026-12-29-gift-voucher-design.md
 * in the workspace root.
 */

export const GIFT_VOUCHER_PRESETS_MUR = [500, 1000, 1500, 2000, 3000]
/** What a website customer may ask for. */
export const GIFT_VOUCHER_MIN_MUR = 500
export const GIFT_VOUCHER_MAX_MUR = 10_000
/** The team can sell outside the website range (e.g. a Rs 300 goodwill voucher). */
export const GIFT_VOUCHER_ADMIN_MIN_MUR = 50
export const GIFT_VOUCHER_ADMIN_MAX_MUR = 50_000
export const GIFT_VOUCHER_MONTHS = 12
/** Money that comes back on a voucher can be spent for at least this long, even if it had expired. */
export const GIFT_VOUCHER_RETURN_DAYS = 30
export const GIFT_VOUCHER_MESSAGE_MAX = 200
export const GIFT_VOUCHER_NAME_MAX = 60

/** No 0/O, 1/I/L: the code gets read off a phone and typed into a DM. */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
const CODE_PREFIX = "GIFT"
const CODE_GROUPS = 3
const CODE_GROUP_LENGTH = 4

/** GIFT-XXXX-XXXX-XXXX: 31^12, about 59 bits. */
export function newVoucherCode(): string {
  const groups = Array.from({ length: CODE_GROUPS }, () =>
    Array.from({ length: CODE_GROUP_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(""),
  )
  return [CODE_PREFIX, ...groups].join("-")
}

/** The private page's address: 192 bits, so it can't be guessed. */
export function newVoucherToken(): string {
  return randomBytes(24).toString("base64url")
}

/**
 * The stored form of whatever was typed or pasted (lower case, spaces, no
 * dashes, prefix left out). Null when it can't be a voucher code.
 */
export function normalizeVoucherCode(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 64) return null
  let chars = raw.toUpperCase().replace(/[^A-Z0-9]/g, "")
  const bodyLength = CODE_GROUPS * CODE_GROUP_LENGTH
  if (chars.length === CODE_PREFIX.length + bodyLength && chars.startsWith(CODE_PREFIX)) {
    chars = chars.slice(CODE_PREFIX.length)
  }
  if (chars.length !== bodyLength) return null
  if ([...chars].some((c) => !CODE_ALPHABET.includes(c))) return null
  return [CODE_PREFIX, ...(chars.match(/.{4}/g) as string[])].join("-")
}

export function voucherLast4(code: string): string {
  return code.slice(-4)
}

export function voucherReference(number: number): string {
  return `GV${number}`
}

export type VoucherStatus = "pending" | "active" | "used" | "expired" | "cancelled"

export type VoucherStateLike = {
  status: string
  balance_mur: number
  expires_at?: Date | string | null
}

/** What the voucher is right now: "used" and "expired" are worked out, never stored. */
export function voucherStatus(v: VoucherStateLike, now: Date = new Date()): VoucherStatus {
  if (v.status === "cancelled") return "cancelled"
  if (v.status !== "active") return "pending"
  if (v.balance_mur <= 0) return "used"
  if (v.expires_at && new Date(v.expires_at).getTime() < now.getTime()) return "expired"
  return "active"
}

const MU_OFFSET_MS = 4 * 60 * 60 * 1000

/** The last moment (Mauritius time) of the same day, GIFT_VOUCHER_MONTHS later. */
export function voucherExpiry(from: Date): Date {
  const mu = new Date(from.getTime() + MU_OFFSET_MS)
  const y = mu.getUTCFullYear()
  const m = mu.getUTCMonth() + GIFT_VOUCHER_MONTHS
  // Day 0 of the next month = the last day of the target month (29 Feb → 28 Feb).
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  const day = Math.min(mu.getUTCDate(), lastDay)
  return new Date(Date.UTC(y, m, day, 23, 59, 59, 999) - MU_OFFSET_MS)
}

/** The last moment (Mauritius time) of the day GIFT_VOUCHER_RETURN_DAYS from now. */
export function voucherReturnExpiry(from: Date): Date {
  const mu = new Date(from.getTime() + MU_OFFSET_MS)
  const day = mu.getUTCDate() + GIFT_VOUCHER_RETURN_DAYS
  return new Date(Date.UTC(mu.getUTCFullYear(), mu.getUTCMonth(), day, 23, 59, 59, 999) - MU_OFFSET_MS)
}

/** "29 December 2027", Mauritius date. */
export function voucherDateLabel(value: Date | string): string {
  const mu = new Date(new Date(value).getTime() + MU_OFFSET_MS)
  const months = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ]
  return `${mu.getUTCDate()} ${months[mu.getUTCMonth()]} ${mu.getUTCFullYear()}`
}

export function formatRs(amount: number): string {
  return `Rs ${Math.round(amount).toLocaleString("en-US")}`
}

export type VoucherRequest = {
  amount_mur: number
  recipient_name: string
  sender_name: string
  message: string
  buyer_name: string
  buyer_phone: string
  buyer_email: string | null
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; field: string; message: string }

function line(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : ""
}

const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/

/**
 * Checks a voucher request. `by` website: names, a phone and an email are
 * needed (the voucher is emailed). `by` admin: the team sells in DMs, where
 * an email is often missing, so only the amount and the buyer's name are.
 */
export function parseVoucherRequest(
  body: Record<string, unknown>,
  by: "website" | "admin",
): ParseResult<VoucherRequest> {
  const bad = (field: string, message: string) => ({ ok: false as const, field, message })
  const min = by === "admin" ? GIFT_VOUCHER_ADMIN_MIN_MUR : GIFT_VOUCHER_MIN_MUR
  const max = by === "admin" ? GIFT_VOUCHER_ADMIN_MAX_MUR : GIFT_VOUCHER_MAX_MUR

  const amount = typeof body.amount_mur === "number" ? body.amount_mur : NaN
  if (!Number.isInteger(amount) || amount < min || amount > max) {
    return bad("amount_mur", `Choose an amount between ${formatRs(min)} and ${formatRs(max)}, in whole rupees.`)
  }

  const recipient = line(body.recipient_name)
  const sender = line(body.sender_name)
  const buyer = line(body.buyer_name)
  if (by === "website" && !recipient) return bad("recipient_name", "Who is the voucher for?")
  if (by === "website" && !sender) return bad("sender_name", "Who is it from?")
  if (!buyer) return bad("buyer_name", by === "admin" ? "The buyer's name is needed." : "Please add your name.")
  for (const [field, value] of [["recipient_name", recipient], ["sender_name", sender], ["buyer_name", buyer]] as const) {
    if (value.length > GIFT_VOUCHER_NAME_MAX) {
      return bad(field, `Please keep the name under ${GIFT_VOUCHER_NAME_MAX} characters.`)
    }
  }

  const message = typeof body.message === "string" ? body.message.replace(/\r\n/g, "\n").trim() : ""
  if (message.length > GIFT_VOUCHER_MESSAGE_MAX) {
    return bad("message", `Please keep the message under ${GIFT_VOUCHER_MESSAGE_MAX} characters.`)
  }

  const phone = line(body.buyer_phone)
  const digits = phone.replace(/\D/g, "")
  if (by === "website" ? digits.length < 7 || digits.length > 15 : digits.length > 15) {
    return bad("buyer_phone", "Please check the phone number.")
  }

  const email = line(body.buyer_email).toLowerCase()
  if (email ? email.length > 200 || !EMAIL_RE.test(email) : by === "website") {
    return bad("buyer_email", "Please check the email address: the voucher is sent there.")
  }

  return {
    ok: true,
    value: {
      amount_mur: amount,
      recipient_name: recipient,
      sender_name: sender,
      message,
      buyer_name: buyer,
      buyer_phone: phone,
      buyer_email: email || null,
    },
  }
}

export function voucherPageUrl(token: string): string {
  const base = (process.env.STOREFRONT_URL ?? "https://dollupboutique.com").replace(/\/+$/, "")
  return `${base}/gift-voucher/${token}`
}

/** The ready-to-send WhatsApp message the buyer forwards to the friend. */
export function voucherShareText(v: {
  recipient_name: string
  amount_mur: number
  token: string
}): string {
  const hello = v.recipient_name ? `Hi ${v.recipient_name}! ` : ""
  return `${hello}I got you a ${formatRs(v.amount_mur)} Doll Up Boutique gift voucher 🎁 Open it here: ${voucherPageUrl(v.token)}`
}

/** api.whatsapp.com, not wa.me: wa.me breaks the emoji. */
export function voucherShareUrl(v: Parameters<typeof voucherShareText>[0]): string {
  return `https://api.whatsapp.com/send?text=${encodeURIComponent(voucherShareText(v))}`
}

/** What a voucher paid on an order, from the order's own metadata. */
export function orderVoucherMur(metadata: Record<string, unknown> | null | undefined): number {
  const n = Number(metadata?.gift_voucher_mur)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

/** What is left to pay once the voucher is taken off. */
export function dueAfterVoucher(total: number, metadata: Record<string, unknown> | null | undefined): number {
  return Math.max(0, Math.round(total) - orderVoucherMur(metadata))
}
