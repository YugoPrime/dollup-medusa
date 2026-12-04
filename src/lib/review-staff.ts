import { MedusaError } from "@medusajs/framework/utils"

import type LoyaltyModuleService from "../modules/loyalty/service"
import type { ReviewDTO, ReviewPhotoDTO, ReviewRequestDTO } from "../modules/review"
import type ReviewModuleService from "../modules/review/service"
import { reviewPhotoCrud, type ReviewPhotoCrud } from "../modules/review/photo-crud"
import { addDaysToMauritiusDate, mauritiusToday } from "./mauritius-date"
import {
  REMIND_AFTER_DAYS,
  REVIEW_POINTS,
  isAdminAutoLine,
  isAskable,
  isJustDelivered,
  isPostageOrder,
  orderKind,
  productKind,
  reviewDeliveredDay,
  reviewDueDate,
  reviewLink,
  type DueFulfillment,
  type ReviewKind,
} from "./review-rules"
import type { OrderForReview } from "./review-submit"

/**
 * Staff side of the review link (dollup-admin `/reviews`): the "Ask for a
 * photo" queue, photo checks and take-back. Pure: services are passed in
 * (routes and the review email job wire them, see src/lib/review-load.ts), so
 * the unit tests run on fakes. Messages here are shown to staff.
 */

export type QueueOrder = OrderForReview & {
  created_at: string
  metadata: Record<string, unknown> | null
  fulfillments?: (DueFulfillment | null)[] | null
  email: string | null
  phone: string | null
}

export type QueueRow = {
  order_id: string
  display_id: number
  name: string
  phone: string | null
  email: string | null
  website: boolean
  kind: ReviewKind
  items: string[]
  due_date: string
  request: { id: string; link: string; asked_at: string | null; asked_via: string | null } | null
  can_remind: boolean
  /** Marked delivered (posted) but not due yet: only in the staff list, which asks for them. */
  just_delivered: boolean
  /** The Mauritius day it was marked delivered, or posted when by_post. */
  delivered_on: string
  by_post: boolean
}

export type QueueOptions = {
  /** Also return orders marked delivered (posted) but not due yet. The staff list sets it; the email job never does. */
  justDelivered?: boolean
}

export type QueueContext = {
  requests: ReviewRequestDTO[]
  reviewedOrderIds: Set<string>
  manualDisplayIds: Set<number>
}

export const DISCREET_ITEM = "Discreet item"

/** The manual "As worn by you" points staff gave before the review link existed. */
const MANUAL_REVIEW_RE = /as worn by you\s*#\s*(\d+)/i

/** Order numbers already settled by hand (loyalty reasons "... As worn by you #<n> ..."). */
export function manualDisplayIds(reasons: (string | null | undefined)[]): Set<number> {
  const out = new Set<number>()
  for (const reason of reasons) {
    const m = typeof reason === "string" ? MANUAL_REVIEW_RE.exec(reason) : null
    if (m) out.add(Number(m[1]))
  }
  return out
}

/**
 * What staff see per order line. Private products are "Discreet item"; so is a
 * line whose product is gone (it can't be classified, it may have been After
 * Dark). Custom lines show their own free-text title (admin only). Several
 * sizes of one product are one item.
 */
function queueItems(order: QueueOrder): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of order.items) {
    const title = item.title ?? ""
    if (isAdminAutoLine(item)) continue
    if (!item.product_id) {
      out.push(title)
      continue
    }
    if (seen.has(item.product_id)) continue
    seen.add(item.product_id)
    if (!item.product || productKind(item.product) === "private") {
      out.push(DISCREET_ITEM)
      continue
    }
    out.push(title)
  }
  return out
}

function isoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/**
 * The due rule (spec §5) plus the request state: one source for the staff list
 * and the review email job. Dropped: not askable (cancelled, exchange,
 * DailyRelief, not due, marked delivered late, older than the window: 7 days
 * never asked, 30 asked), unconverted drafts, reviewed,
 * settled by hand, and requests that are skipped, reminded (Remind is once,
 * then the row drops off) or used. With `justDelivered`, orders marked
 * delivered but not due yet come back too, flagged `just_delivered`. Sorted
 * oldest due first.
 */
export function buildQueue(
  orders: QueueOrder[],
  ctx: QueueContext,
  today: string,
  opts: QueueOptions = {},
): QueueRow[] {
  const requests = new Map(ctx.requests.map((r) => [r.order_id, r]))
  const remindBy = addDaysToMauritiusDate(today, -REMIND_AFTER_DAYS)
  const rows: QueueRow[] = []
  for (const o of orders) {
    if (o.status === "draft") continue
    const req = requests.get(o.id) ?? null
    // Never asked: 7-day window; asked: 30 days, so its reminder still shows.
    const askable = isAskable(o, today, { asked: !!req?.asked_at })
    const early = !askable && opts.justDelivered === true && isJustDelivered(o, today)
    if (!early && !askable) continue
    if (ctx.reviewedOrderIds.has(o.id)) continue
    if (ctx.manualDisplayIds.has(o.display_id)) continue
    if (req && (req.skipped_at || req.reminded_at || req.used_at)) continue

    const askedAt = isoOrNull(req?.asked_at)
    const askedDay = askedAt ? mauritiusToday(new Date(askedAt)) : null
    rows.push({
      order_id: o.id,
      display_id: o.display_id,
      name: [o.first_name, o.last_name]
        .map((s) => s?.trim())
        .filter(Boolean)
        .join(" "),
      phone: o.phone,
      email: o.email,
      website: o.metadata?.cart_type != null,
      kind: req?.kind ?? orderKind(o.items.map((i) => i.product)),
      items: queueItems(o),
      due_date: reviewDueDate(o)!,
      request: req
        ? { id: req.id, link: reviewLink(req.token), asked_at: askedAt, asked_via: req.asked_via ?? null }
        : null,
      can_remind: askedDay !== null && askedDay <= remindBy,
      just_delivered: early,
      delivered_on: reviewDeliveredDay(o)!,
      by_post: isPostageOrder(o),
    })
  }
  rows.sort((a, b) => a.due_date.localeCompare(b.due_date) || a.display_id - b.display_id)
  return rows
}

// ---------------------------------------------------------------------------
// Photo checks and take-back
// ---------------------------------------------------------------------------

export type PhotoApprovedEmail = { customerId: string; pointsAdded: number; balance: number }

type LoggerLike = { error(msg: string): void }

export type DecideDeps = {
  reviews: ReviewModuleService
  loyalty: LoyaltyModuleService
  deleteObject(key: string): Promise<void>
  sendPhotoApprovedEmail(a: PhotoApprovedEmail): Promise<void>
  /** The order's display_id, for the ledger reasons ("Review #1203 photo ..."). */
  loadDisplayId(orderId: string): Promise<number>
  logger?: LoggerLike
}

export type TakeBackDeps = {
  reviews: ReviewModuleService
  loyalty: LoyaltyModuleService
  loadDisplayId(orderId: string): Promise<number>
}

const invalid = (m: string) => new MedusaError(MedusaError.Types.INVALID_DATA, m)

async function getReview(reviews: ReviewModuleService, reviewId: string): Promise<ReviewDTO> {
  const [row] = reviewId ? await reviews.listReviews({ id: reviewId }, { take: 1 }) : []
  if (!row) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Review not found")
  return row as unknown as ReviewDTO
}

/** True when another photo that isn't rejected still points at this R2 object (same image, same sha key). */
async function keyStillUsed(crud: ReviewPhotoCrud, photo: ReviewPhotoDTO): Promise<boolean> {
  const rows = await crud.listReviewPhotos({ photo_key: photo.photo_key })
  return rows.some((r) => r.id !== photo.id && r.status !== "rejected")
}

function logError(logger: LoggerLike | undefined, msg: string): void {
  try {
    logger?.error(msg)
  } catch {
    // logging is best-effort
  }
}

/**
 * One staff "Save" on a review's photos. Each photo leaves `pending` through
 * the atomic `decidePhoto` first; only the call that moved it credits it
 * (approve, 25 points) or deletes its R2 object (reject), so two staff or a
 * double click never pay or delete twice. Then one "photo points are in" email
 * for everything this call credited.
 *
 * A failed credit or delete puts that photo back to pending (a retry redoes
 * it), the rest carries on, and the first error is thrown at the end. A failed
 * email is only logged: the points are in.
 */
export async function decidePhotos(
  deps: DecideDeps,
  reviewId: string,
  approve: string[],
  reject: string[],
  now: Date = new Date(),
): Promise<{ approved: number; rejected: number; points: number }> {
  const approveIds = [...new Set(approve)]
  const rejectIds = [...new Set(reject)]
  const both = approveIds.find((id) => rejectIds.includes(id))
  if (both) throw invalid(`Photo ${both} can't be approved and rejected at once`)

  const review = await getReview(deps.reviews, reviewId)
  const crud = reviewPhotoCrud(deps.reviews)
  const photos = new Map((await crud.listReviewPhotos({ review_id: review.id })).map((p) => [p.id, p]))
  const unknown = [...approveIds, ...rejectIds].find((id) => !photos.has(id))
  if (unknown) throw invalid(`Photo ${unknown} is not part of this review`)
  const displayId = await deps.loadDisplayId(review.order_id)

  let approved = 0
  let rejected = 0
  let points = 0
  let balance: number | null = null
  let failure: unknown = null

  for (const id of approveIds) {
    const photo = photos.get(id)!
    if (!(await deps.reviews.decidePhoto(id, "approved", now))) continue
    try {
      const account = await deps.loyalty.adjustPoints(review.customer_id, REVIEW_POINTS.photo, {
        reason: `Review #${displayId} photo ${photo.product_title}`,
      })
      approved++
      points += REVIEW_POINTS.photo
      const b = (account as { points_balance?: unknown } | undefined)?.points_balance
      if (typeof b === "number") balance = b
    } catch (err) {
      await deps.reviews.undoPhotoDecision(id, "approved").catch((e) =>
        logError(deps.logger, `[reviews] could not undo the approved decision on photo ${id} (review ${review.id}); fix it by hand: ${(e as Error)?.message ?? String(e)}`),
      )
      failure ??= err
    }
  }

  for (const id of rejectIds) {
    const photo = photos.get(id)!
    if (!(await deps.reviews.decidePhoto(id, "rejected", now))) continue
    try {
      if (!(await keyStillUsed(crud, photo))) await deps.deleteObject(photo.photo_key)
      rejected++
    } catch (err) {
      await deps.reviews.undoPhotoDecision(id, "rejected").catch((e) =>
        logError(deps.logger, `[reviews] could not undo the rejected decision on photo ${id} (review ${review.id}); fix it by hand: ${(e as Error)?.message ?? String(e)}`),
      )
      failure ??= err
    }
  }

  if (points > 0) {
    try {
      if (balance === null) {
        balance = Number((await deps.loyalty.getAccount(review.customer_id)).points_balance ?? 0)
      }
      await deps.sendPhotoApprovedEmail({ customerId: review.customer_id, pointsAdded: points, balance })
    } catch (err) {
      logError(
        deps.logger,
        `[reviews] photo-approved email for review ${review.id} failed: ${(err as Error)?.message ?? String(err)}`,
      )
    }
  }

  if (failure) throw failure
  return { approved, rejected, points }
}

/** Words points + approved photo points not yet taken back. Pending photos never count. */
export function owedPoints(review: ReviewDTO, photos: ReviewPhotoDTO[]): number {
  const photoPoints = photos
    .filter((p) => p.status === "approved")
    .reduce((sum, p) => sum + (Number(p.points) || 0), 0)
  return Math.max(0, (Number(review.words_points) || 0) + photoPoints - (Number(review.points_taken_back) || 0))
}

/**
 * Takes back what the review paid that's still owed, capped at her current
 * balance (never below 0), in one negative adjustment. The optimistic guard on
 * points_taken_back (claimTakeBack) lets only one of two concurrent calls take;
 * if the adjustment then fails, the claim is released.
 */
export async function takeBackReviewPoints(
  deps: TakeBackDeps,
  reviewId: string,
): Promise<{ taken: number }> {
  const review = await getReview(deps.reviews, reviewId)
  const photos = await reviewPhotoCrud(deps.reviews).listReviewPhotos({ review_id: review.id })
  const owed = owedPoints(review, photos)
  if (owed <= 0) return { taken: 0 }

  const account = await deps.loyalty.getAccount(review.customer_id)
  const taken = Math.min(owed, Math.max(0, Math.trunc(Number(account.points_balance) || 0)))
  if (taken <= 0) return { taken: 0 }
  const displayId = await deps.loadDisplayId(review.order_id)

  const won = await deps.reviews.claimTakeBack(review.id, Number(review.points_taken_back) || 0, taken)
  if (!won) return { taken: 0 }
  try {
    await deps.loyalty.adjustPoints(review.customer_id, -taken, { reason: `Review #${displayId} taken back` })
  } catch (err) {
    await deps.reviews.releaseTakeBack(review.id, taken).catch(() => undefined)
    throw err
  }
  return { taken }
}

// ---------------------------------------------------------------------------
// Submitted reviews list
// ---------------------------------------------------------------------------

export type StaffReviewPhoto = {
  id: string
  product_title: string
  /** null once rejected: the R2 object is deleted. */
  url: string | null
  status: ReviewPhotoDTO["status"]
  points: number
}

export type StaffReview = {
  id: string
  display_id: number | null
  email: string | null
  /** The order's shipping_address phone / first name (for "Ask for Facebook"); null when blank. */
  phone: string | null
  first_name: string | null
  kind: ReviewKind
  words: string | null
  consent_website: boolean
  consent_stories: boolean
  created_at: string
  words_points: number
  points_taken_back: number
  photos: StaffReviewPhoto[]
}

/** Public URL of an R2 key: `${R2_PUBLIC_URL}/${key}`, trailing slash on the base stripped. */
export function photoUrl(key: string, base: string = process.env.R2_PUBLIC_URL ?? ""): string {
  return `${base.replace(/\/$/, "")}/${key}`
}

/** What the staff list needs from a review's order (one batched order query). */
export type StaffReviewOrder = {
  display_id: number | null
  email: string | null
  phone: string | null
  first_name: string | null
}

/**
 * Shapes reviews for the staff list. `email` is the account that got the
 * points; the order's email (a `.local` placeholder on DM orders) only when the
 * account can't be found. `phone` and `first_name` are the order's.
 */
export function buildStaffReviews(input: {
  reviews: ReviewDTO[]
  photos: ReviewPhotoDTO[]
  requests: ReviewRequestDTO[]
  orders: Map<string, StaffReviewOrder>
  customerEmails: Map<string, string>
}): StaffReview[] {
  const kinds = new Map(input.requests.map((r) => [r.id, r.kind]))
  const photosByReview = new Map<string, ReviewPhotoDTO[]>()
  for (const p of input.photos) {
    const list = photosByReview.get(p.review_id) ?? []
    list.push(p)
    photosByReview.set(p.review_id, list)
  }
  return input.reviews.map((r) => {
    const photos = photosByReview.get(r.id) ?? []
    const order = input.orders.get(r.order_id)
    return {
      id: r.id,
      display_id: order?.display_id ?? null,
      email: input.customerEmails.get(r.customer_id) ?? order?.email ?? null,
      phone: order?.phone ?? null,
      first_name: order?.first_name ?? null,
      kind: kinds.get(r.request_id) ?? (photos.length > 0 ? "photo" : "words"),
      words: r.words ?? null,
      consent_website: r.consent_website === true,
      consent_stories: r.consent_stories === true,
      created_at: isoOrNull(r.created_at) ?? "",
      words_points: Number(r.words_points) || 0,
      points_taken_back: Number(r.points_taken_back) || 0,
      photos: photos.map((p) => ({
        id: p.id,
        product_title: p.product_title,
        url: p.status === "rejected" ? null : photoUrl(p.photo_key),
        status: p.status,
        points: Number(p.points) || 0,
      })),
    }
  })
}
