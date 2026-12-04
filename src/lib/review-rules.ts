import { randomBytes } from "crypto"
import { addDaysToMauritiusDate, mauritiusToday } from "./mauritius-date"

export type ReviewKind = "photo" | "words" | "private"

export const REVIEW_POINTS = { wordsPhotoOrder: 25, wordsOtherOrder: 50, photo: 25 }
export const MAX_PHOTOS = 5
export const MIN_WORDS = 15
export const LINK_DAYS = 30
export const REMIND_AFTER_DAYS = 4
export const ASK_WINDOW_DAYS = 30
/** A never-asked order drops off the ask list this many days after its due day. */
export const NEW_ASK_WINDOW_DAYS = 7
/** Marked delivered more than this many days after the booked day: never asked. */
export const LATE_MARK_DAYS = 7

export type ProductLike = {
  categories?:
    | {
        handle?: string | null
        parent_category?: { handle?: string | null } | null
      }[]
    | null
  metadata?: Record<string, unknown> | null
}

const PRIVATE_HANDLES = new Set(["intimates", "toys"])
const WORDS_HANDLES = new Set(["lingerie", "pajamas", "essentials"])
/** Order kind rank: private wins, then photo, then words (Rahvi, 2 Dec 2026). */
const RANK: Record<ReviewKind, number> = { words: 0, photo: 1, private: 2 }

/** null = order line with no product. */
export function productKind(p: ProductLike | null): ReviewKind | null {
  if (!p) return null
  if (p.metadata?.unlisted === true) return "private"
  const handles = (p.categories ?? []).flatMap((c) => [
    c.handle,
    c.parent_category?.handle,
  ])
  if (handles.some((h) => h && PRIVATE_HANDLES.has(h))) return "private"
  if (handles.some((h) => h && WORDS_HANDLES.has(h))) return "words"
  return "photo"
}

/**
 * dollup-admin's auto-appended DM order lines, titled exactly as it writes them
 * (dollup-admin src/lib/admin-order-lines.ts: DELIVERY_LINE_RE, DISCOUNT_TITLE,
 * ADJUSTMENT_TITLE; legacy delivery lines were `Delivery — ${deliveryMethod}...`).
 */
const ADMIN_DELIVERY_LINE_RE = /^Delivery\s—/
const ADMIN_AUTO_TITLES = new Set(["Discount", "Adjustment"])

/**
 * A DM order's money line (delivery, discount, total adjustment), not an item:
 * never shown on the review page nor in the staff list. Only a line with no
 * product can be one.
 */
export function isAdminAutoLine(item: { title?: string | null; product_id?: string | null }): boolean {
  if (item.product_id) return false
  const title = item.title ?? ""
  return ADMIN_DELIVERY_LINE_RE.test(title) || ADMIN_AUTO_TITLES.has(title)
}

/**
 * A private line makes the whole order private. Otherwise one photo line makes
 * it a photo order: lingerie / essentials lines in it still get no photo slot
 * (photoAllowed is per product). No products at all = "words".
 */
export function orderKind(products: (ProductLike | null)[]): ReviewKind {
  let best: ReviewKind | null = null
  for (const p of products) {
    const k = productKind(p)
    if (k && (best === null || RANK[k] > RANK[best])) best = k
  }
  return best ?? "words"
}

export function wordsPoints(kind: ReviewKind): number {
  return kind === "photo"
    ? REVIEW_POINTS.wordsPhotoOrder
    : REVIEW_POINTS.wordsOtherOrder
}

export type DueFulfillment = {
  created_at?: Date | string | null
  delivered_at?: Date | string | null
  canceled_at?: Date | string | null
}

export type DueOrderLike = {
  status: string
  created_at: Date | string
  metadata: Record<string, unknown> | null
  fulfillments?: (DueFulfillment | null)[] | null
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const LOCAL_METHODS = new Set(["Home Delivery", "My Delivery", "Pick Up"])
const POSTAGE_METHODS = new Set([
  "Postage",
  "Express Postage",
  "Rodrigues Postage",
])
/** Rahvi, 1 Dec 2026: ask 1 day after the order is marked delivered. */
const DAYS_AFTER_DELIVERED = 1
/** Postage: the fulfillment is the posting, so allow for the post. */
const DAYS_AFTER_POSTED = 5

function toMauritiusDay(value: Date | string | null | undefined): string | null {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : mauritiusToday(d)
}

/**
 * The Mauritius day the order was marked delivered (posted, for postage): the
 * newest live fulfillment, its delivered_at (Rapido) before its created_at
 * (admin Mark delivered / collected / posted). Manual-only orders have no
 * fulfillment, only dm_delivered: they count from the booked day.
 */
function deliveredDay(o: DueOrderLike): string | null {
  const live = (o.fulfillments ?? [])
    .filter((f): f is DueFulfillment => !!f && !f.canceled_at && !!f.created_at)
    .sort((a, b) => new Date(b.created_at!).getTime() - new Date(a.created_at!).getTime())[0]
  if (live) return toMauritiusDay(live.delivered_at) ?? toMauritiusDay(live.created_at)
  const meta = o.metadata ?? {}
  if (meta.dm_delivered !== true) return null
  const raw = typeof meta.delivery_date === "string" ? meta.delivery_date.trim() : ""
  return DATE_RE.test(raw) ? raw : toMauritiusDay(o.created_at)
}

/**
 * When the review ask is due: 1 day after the order is marked delivered (5
 * after posting). Never (null) for DailyRelief sales, unknown delivery ways,
 * orders not delivered yet, and orders marked delivered more than
 * LATE_MARK_DAYS after their booked day (Rahvi, 4 Dec 2026: closing old
 * orders late must not ask for a review).
 */
export function reviewDueDate(o: DueOrderLike): string | null {
  const meta = o.metadata ?? {}
  if (meta.point_of_sale === "DailyRelief") return null
  const method = typeof meta.delivery_method === "string" ? meta.delivery_method : ""
  const days = LOCAL_METHODS.has(method)
    ? DAYS_AFTER_DELIVERED
    : POSTAGE_METHODS.has(method)
      ? DAYS_AFTER_POSTED
      : null
  if (days === null) return null
  const base = deliveredDay(o)
  if (!base) return null
  const booked = typeof meta.delivery_date === "string" ? meta.delivery_date.trim() : ""
  if (DATE_RE.test(booked) && base > addDaysToMauritiusDate(booked, LATE_MARK_DAYS)) return null
  return addDaysToMauritiusDate(base, days)
}

/** The day reviewDueDate counts from (delivered, or posted for postage); null when the order is never asked. */
export function reviewDeliveredDay(o: DueOrderLike): string | null {
  return reviewDueDate(o) ? deliveredDay(o) : null
}

export function isPostageOrder(o: { metadata: Record<string, unknown> | null }): boolean {
  const method = o.metadata?.delivery_method
  return typeof method === "string" && POSTAGE_METHODS.has(method)
}

/**
 * Marked delivered (posted, for postage) but not due yet. Rahvi, 3 Dec 2026:
 * customers say "received" minutes after delivery, so the staff list shows
 * these and staff can send the link right then. The review email never uses
 * this: it waits for the due day.
 */
export function isJustDelivered(o: DueOrderLike, today: string): boolean {
  if (o.status === "canceled") return false
  if (o.metadata?.exchanged_from) return false
  const due = reviewDueDate(o)
  return !!due && due > today
}

/**
 * Due today or earlier, and still inside the window: NEW_ASK_WINDOW_DAYS for
 * an order nobody asked yet (Rahvi, 4 Dec 2026), ASK_WINDOW_DAYS once asked so
 * the reminder can still show.
 */
export function isAskable(o: DueOrderLike, today: string, opts: { asked?: boolean } = {}): boolean {
  if (o.status === "canceled") return false
  if (o.metadata?.exchanged_from) return false
  const due = reviewDueDate(o)
  if (!due) return false
  const window = opts.asked ? ASK_WINDOW_DAYS : NEW_ASK_WINDOW_DAYS
  return due <= today && due >= addDaysToMauritiusDate(today, -window)
}

export function displayName(
  first: string | null,
  last: string | null,
  kind: ReviewKind
): string {
  const f = first?.trim()
  if (kind === "private" || !f) return "Verified buyer"
  const l = last?.trim()
  return l ? `${f} ${l[0].toUpperCase()}.` : f
}

export function newReviewToken(): string {
  return randomBytes(32).toString("base64url")
}

/** STOREFRONT_URL without trailing slashes (so `${base}/x` never has a `//`). */
export function storefrontBase(): string {
  return (process.env.STOREFRONT_URL ?? "https://dollupboutique.com").trim().replace(/\/+$/, "")
}

export function reviewLink(token: string): string {
  return `${storefrontBase()}/review/${token}`
}

export function requestStatus(
  r: { used_at: Date | null; expires_at: Date },
  now: Date
): "open" | "used" | "expired" {
  if (r.used_at) return "used"
  if (r.expires_at.getTime() <= now.getTime()) return "expired"
  return "open"
}

export function isNonWebsiteOrder(meta: Record<string, unknown> | null): boolean {
  const s = meta?.source
  return s === "dm_admin" || s === "hermes"
}
