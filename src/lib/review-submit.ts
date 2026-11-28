import { createHash } from "node:crypto"
import { MedusaError } from "@medusajs/framework/utils"

import type LoyaltyModuleService from "../modules/loyalty/service"
import type { ReviewRequestDTO } from "../modules/review"
import type ReviewModuleService from "../modules/review/service"
import { reviewPhotoCrud } from "../modules/review/photo-crud"
import { hasImageMagic } from "../modules/newsletter/route-deps"
import {
  MAX_PHOTOS,
  MIN_WORDS,
  REVIEW_POINTS,
  displayName,
  isAdminAutoLine,
  productKind,
  requestStatus,
  wordsPoints,
  type ProductLike,
  type ReviewKind,
} from "./review-rules"

/**
 * Customer side of the review link: the public view of a request, the photo
 * upload checks and the submit flow. Pure: services and order loading are
 * passed in (routes wire them, see src/lib/review-load.ts), so the unit tests
 * run on fakes.
 *
 * Every message thrown here is shown to the customer on the review page:
 * plain English, and never a private (After Dark, toys, unlisted) or custom
 * line's title.
 */

export type OrderForReview = {
  id: string
  display_id: number
  status: string
  first_name: string | null
  last_name: string | null
  items: {
    title: string
    thumbnail: string | null
    product_id: string | null
    product: ProductLike | null
  }[]
}

export type PublicItem =
  | {
      type: "product"
      title: string
      thumbnail: string | null
      product_id: string
      photo_allowed: boolean
    }
  | { type: "discreet" }
  | { type: "other" }

export type PublicReviewRequest = {
  first_name: string | null
  last_name: string | null
  display_id: number
  kind: ReviewKind
  status: "open" | "used" | "expired"
  items: PublicItem[]
}

export type SubmitInput = {
  token: string
  customerId: string
  words: string | null
  photos: { product_id: string; photo_key: string }[]
  consent_website: boolean
  consent_stories: boolean
}

export type SubmitDeps = {
  reviews: ReviewModuleService
  loyalty: LoyaltyModuleService
  loadOrder(orderId: string): Promise<OrderForReview>
  /** The customer record's created_at (null if not found): welcome_pending only for a new account. */
  loadCustomerCreatedAt(customerId: string): Promise<Date | null>
  /** Optional: where a failed undo is logged (so a stuck row can be fixed by hand). */
  logger?: { error: (msg: string) => void }
}

export type SubmitResult = {
  review_id: string
  points_now: number
  points_pending: number
  balance: number
  welcome_pending: boolean
  welcome_bonus: number
}

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024
export const MAX_WORDS_LENGTH = 2000
/** The welcome subscriber runs async right after sign-up; older accounts get no "pending" welcome. */
export const WELCOME_PENDING_WINDOW_MS = 10 * 60 * 1000
/** Pending photos may be deleted (rejected): no edge cache may keep serving them. */
export const REVIEW_PHOTO_CACHE_CONTROL = "no-store"

export const REVIEW_MESSAGES = {
  expired: "This link has expired",
  used: "This review is already in",
  wordsTooShort: `Please write at least ${MIN_WORDS} characters.`,
  wordsTooLong: `Please keep your review under ${MAX_WORDS_LENGTH} characters.`,
  nothing: "Please add a photo or write a few words.",
  noPhotos: "Photos can't be added to this order.",
  tooManyPhotos: `You can add up to ${MAX_PHOTOS} photos.`,
  onePhotoPerItem: "Please add only one photo per item.",
  notInOrder: "That item isn't in this order.",
  noPhotoForItem: "This item can't have a photo.",
  badPhotoKey: "A photo didn't upload properly. Please add it again.",
  badForm: "Something went wrong with the form. Please reload the page and try again.",
  chooseJpgPng: "Please choose a JPG or PNG photo.",
  tooBig: "This photo is too big. Please choose a smaller one.",
  signIn: "Please log in first.",
  unexpected: "Something went wrong. Please try again.",
} as const

const invalid = (m: string) => new MedusaError(MedusaError.Types.INVALID_DATA, m)
const notAllowed = (m: string) => new MedusaError(MedusaError.Types.NOT_ALLOWED, m)
const notFound = () => new MedusaError(MedusaError.Types.NOT_FOUND, REVIEW_MESSAGES.expired)

/** A request staff skipped is closed: it reads as expired (a used one stays used). */
function statusOf(
  req: ReviewRequestDTO,
  now: Date,
  order?: Pick<OrderForReview, "status">,
): "open" | "used" | "expired" {
  const status = requestStatus(
    { used_at: req.used_at ?? null, expires_at: new Date(req.expires_at) },
    now,
  )
  if (status === "open" && req.skipped_at) return "expired"
  // A cancelled order's link must not pay points (a used one stays used).
  if (status === "open" && order?.status === "canceled") return "expired"
  return status
}

/** The request must be open; used/expired get the customer-facing NOT_ALLOWED. */
function assertOpen(req: ReviewRequestDTO, now: Date, order?: Pick<OrderForReview, "status">): void {
  const status = statusOf(req, now, order)
  if (status === "used") throw notAllowed(REVIEW_MESSAGES.used)
  if (status === "expired") throw notAllowed(REVIEW_MESSAGES.expired)
}

/** First order line per product id (several sizes of one dress are one item). */
function productLines(order: OrderForReview): Map<string, OrderForReview["items"][number]> {
  const lines = new Map<string, OrderForReview["items"][number]>()
  for (const item of order.items) {
    if (item.product_id && item.product && !lines.has(item.product_id)) {
      lines.set(item.product_id, item)
    }
  }
  return lines
}

/** A photo slot needs a photo request AND a photo-kind product. */
function photoAllowed(kind: ReviewKind, product: ProductLike | null): boolean {
  return kind === "photo" && productKind(product) === "photo"
}

/**
 * What the review page may show. Private products are `discreet`, lines with no
 * (or a deleted) product are `other`: neither carries a title, thumbnail or id.
 * Used/expired links carry no items: the page only shows a thank-you or an
 * expired message.
 */
export function buildPublicRequest(
  order: OrderForReview,
  req: ReviewRequestDTO,
  now: Date,
): PublicReviewRequest {
  const status = statusOf(req, now, order)
  const items: PublicItem[] = []
  if (status === "open") {
    const seen = new Set<string>()
    for (const item of order.items) {
      if (isAdminAutoLine(item)) continue
      if (!item.product_id || !item.product) {
        items.push({ type: "other" })
        continue
      }
      if (seen.has(item.product_id)) continue
      seen.add(item.product_id)
      if (productKind(item.product) === "private") {
        items.push({ type: "discreet" })
        continue
      }
      items.push({
        type: "product",
        title: item.title,
        thumbnail: item.thumbnail ?? null,
        product_id: item.product_id,
        photo_allowed: photoAllowed(req.kind, item.product),
      })
    }
  }
  return {
    first_name: order.first_name ?? null,
    last_name: order.last_name ?? null,
    display_id: order.display_id,
    kind: req.kind,
    status,
    items,
  }
}

export async function getPublicRequest(
  deps: Pick<SubmitDeps, "reviews" | "loadOrder">,
  token: string,
  now: Date = new Date(),
): Promise<PublicReviewRequest> {
  const req = token ? await deps.reviews.getRequestByToken(token) : null
  if (!req) throw notFound()
  const order = await deps.loadOrder(req.order_id)
  return buildPublicRequest(order, req, now)
}

/** The only key shape the photo route produces: reviews/<order_id>/<32 hex>.<jpg|png>. */
function isPhotoKeyFor(orderId: string, key: string): boolean {
  const prefix = `reviews/${orderId}/`
  return key.startsWith(prefix) && /^[0-9a-f]{32}\.(jpg|png)$/.test(key.slice(prefix.length))
}

/** Photo-slot checks shared by the upload and the submit. */
function assertPhotoProduct(
  kind: ReviewKind,
  lines: Map<string, OrderForReview["items"][number]>,
  productId: string,
): OrderForReview["items"][number] {
  if (kind !== "photo") throw invalid(REVIEW_MESSAGES.noPhotos)
  const line = lines.get(productId)
  if (!line) throw invalid(REVIEW_MESSAGES.notInOrder)
  if (!photoAllowed(kind, line.product)) throw invalid(REVIEW_MESSAGES.noPhotoForItem)
  return line
}

export type PhotoUploadInput = {
  token: string
  product_id: unknown
  content_type: unknown
  base64: unknown
}

/**
 * Checks one photo upload and returns where to store it. The route does the
 * R2 put (with `cacheControl`: no-store, a rejected photo is deleted and must
 * 404 at once). Key = reviews/<order_id>/<first 32 hex of sha256>.<ext>.
 */
export async function preparePhotoUpload(
  deps: Pick<SubmitDeps, "reviews" | "loadOrder">,
  input: PhotoUploadInput,
  now: Date = new Date(),
): Promise<{
  key: string
  body: Buffer
  contentType: "image/jpeg" | "image/png"
  cacheControl: string
}> {
  const productId = typeof input.product_id === "string" ? input.product_id : ""
  const base64 = typeof input.base64 === "string" ? input.base64 : ""
  if (!productId) throw invalid(REVIEW_MESSAGES.badForm)
  if (input.content_type !== "image/jpeg" && input.content_type !== "image/png") {
    throw invalid(REVIEW_MESSAGES.chooseJpgPng)
  }
  const contentType: "image/jpeg" | "image/png" = input.content_type

  const req = input.token ? await deps.reviews.getRequestByToken(input.token) : null
  if (!req) throw notFound()
  assertOpen(req, now)
  if (req.kind !== "photo") throw invalid(REVIEW_MESSAGES.noPhotos)
  const order = await deps.loadOrder(req.order_id)
  assertOpen(req, now, order)
  assertPhotoProduct(req.kind, productLines(order), productId)

  const body = Buffer.from(base64, "base64")
  if (body.byteLength === 0) throw invalid(REVIEW_MESSAGES.chooseJpgPng)
  if (body.byteLength > MAX_PHOTO_BYTES) throw invalid(REVIEW_MESSAGES.tooBig)
  if (!hasImageMagic(body, contentType)) throw invalid(REVIEW_MESSAGES.chooseJpgPng)

  const sha = createHash("sha256").update(body).digest("hex").slice(0, 32)
  const ext = contentType === "image/png" ? "png" : "jpg"
  return {
    key: `reviews/${req.order_id}/${sha}.${ext}`,
    body,
    contentType,
    cacheControl: REVIEW_PHOTO_CACHE_CONTROL,
  }
}

/** Shape-checks the submit body (everything but token/customer). */
export function parseSubmitBody(raw: unknown): Omit<SubmitInput, "token" | "customerId"> {
  if (!raw || typeof raw !== "object") throw invalid(REVIEW_MESSAGES.badForm)
  const b = raw as Record<string, unknown>
  if (b.words != null && typeof b.words !== "string") throw invalid(REVIEW_MESSAGES.badForm)
  const photosRaw = b.photos ?? []
  if (!Array.isArray(photosRaw)) throw invalid(REVIEW_MESSAGES.badForm)
  const photos = photosRaw.map((p) => {
    const ph = (p ?? {}) as Record<string, unknown>
    if (typeof ph.product_id !== "string" || typeof ph.photo_key !== "string") {
      throw invalid(REVIEW_MESSAGES.badForm)
    }
    return { product_id: ph.product_id, photo_key: ph.photo_key }
  })
  return {
    words: typeof b.words === "string" ? b.words : null,
    photos,
    consent_website: b.consent_website === true,
    consent_stories: b.consent_stories === true,
  }
}

/**
 * Validate everything → claim the request (atomic, used_at) → create the review
 * and its pending photos → credit the words points. Any throw after the claim
 * deletes what was created, releases the claim and rethrows. Photo points are
 * credited later, when staff approve.
 */
export async function submitReview(
  deps: SubmitDeps,
  input: SubmitInput,
  now: Date = new Date(),
): Promise<SubmitResult> {
  const req = input.token ? await deps.reviews.getRequestByToken(input.token) : null
  if (!req) throw notFound()
  assertOpen(req, now)
  const kind = req.kind

  const words = input.words?.trim() || null
  if (words !== null && words.length < MIN_WORDS) throw invalid(REVIEW_MESSAGES.wordsTooShort)
  if (words !== null && words.length > MAX_WORDS_LENGTH) throw invalid(REVIEW_MESSAGES.wordsTooLong)
  if (kind !== "photo" && words === null) throw invalid(REVIEW_MESSAGES.wordsTooShort)

  const photos = input.photos ?? []
  if (photos.length > 0 && kind !== "photo") throw invalid(REVIEW_MESSAGES.noPhotos)
  if (photos.length > MAX_PHOTOS) throw invalid(REVIEW_MESSAGES.tooManyPhotos)
  if (kind === "photo" && words === null && photos.length === 0) {
    throw invalid(REVIEW_MESSAGES.nothing)
  }

  const order = await deps.loadOrder(req.order_id)
  assertOpen(req, now, order)
  const lines = productLines(order)
  const seen = new Set<string>()
  const photoRows = photos.map((ph) => {
    if (seen.has(ph.product_id)) throw invalid(REVIEW_MESSAGES.onePhotoPerItem)
    seen.add(ph.product_id)
    const line = assertPhotoProduct(kind, lines, ph.product_id)
    if (!isPhotoKeyFor(order.id, ph.photo_key)) throw invalid(REVIEW_MESSAGES.badPhotoKey)
    return { product_id: ph.product_id, product_title: line.title, photo_key: ph.photo_key }
  })

  const pointsNow = words !== null ? wordsPoints(kind) : 0
  const pointsPending = photoRows.length * REVIEW_POINTS.photo

  // Read before the claim so nothing after the credit can fail: by then the
  // review is in and paid, and an error would only confuse the customer.
  const account = await deps.loyalty.getAccount(input.customerId)
  const settings = await deps.loyalty.getSettings()
  const createdAt = await deps.loadCustomerCreatedAt(input.customerId)

  const claimed = await deps.reviews.claimRequest(req.id)
  if (!claimed) throw notAllowed(REVIEW_MESSAGES.used)

  let reviewId: string | null = null
  let photoIds: string[] = []
  let credited: unknown
  try {
    const review = (await deps.reviews.createReviews({
      order_id: order.id,
      request_id: req.id,
      customer_id: input.customerId,
      words,
      words_points: pointsNow,
      consent_website: input.consent_website === true,
      consent_stories: input.consent_stories === true,
      display_name: displayName(order.first_name, order.last_name, kind),
    } as unknown as Parameters<ReviewModuleService["createReviews"]>[0])) as unknown as { id: string }
    reviewId = review.id

    if (photoRows.length > 0) {
      // Runtime names, not the typed "ReviewPhotoes" ones (see photo-crud.ts).
      const created = await reviewPhotoCrud(deps.reviews).createReviewPhotos(
        photoRows.map((r) => ({
          ...r,
          review_id: review.id,
          status: "pending",
          points: 0,
        })),
      )
      photoIds = created.map((p) => p.id)
    }

    if (pointsNow > 0) {
      credited = await deps.loyalty.adjustPoints(input.customerId, pointsNow, {
        reason: `Review #${order.display_id} words`,
      })
    }
  } catch (err) {
    await undo(deps.reviews, req.id, reviewId, photoIds, deps.logger)
    throw err
  }

  const creditedBalance = (credited as { points_balance?: unknown } | undefined)?.points_balance
  const creditedBalanceOrEstimate =
    typeof creditedBalance === "number"
      ? creditedBalance
      : Number(account.points_balance ?? 0) + pointsNow
  // Read AFTER the credit, and the balance from the same moment: if the welcome
  // landed between the pre-read and now, the balance already includes it and
  // the page must not add it again. The review is paid by here, so never throw.
  let hasWelcome = true // unknown (read failed) counts as "no welcome pending": never double-count
  let balance = creditedBalanceOrEstimate
  try {
    hasWelcome = await deps.loyalty.hasWelcomeBonus(input.customerId)
    const fresh = Number((await deps.loyalty.getAccount(input.customerId)).points_balance)
    if (Number.isFinite(fresh)) balance = fresh
  } catch {
    hasWelcome = true
  }
  const welcomeBonus = Number(settings.welcome_bonus_points ?? 0)
  // Only a just-created account still waits for its welcome (the subscriber
  // runs async after sign-up). An old account without a welcome row never gets one.
  const newAccount =
    createdAt !== null &&
    !Number.isNaN(new Date(createdAt).getTime()) &&
    now.getTime() - new Date(createdAt).getTime() <= WELCOME_PENDING_WINDOW_MS

  return {
    review_id: reviewId!,
    points_now: pointsNow,
    points_pending: pointsPending,
    balance,
    welcome_pending: !hasWelcome && welcomeBonus > 0 && newAccount,
    welcome_bonus: welcomeBonus,
  }
}

/** Best effort, every step: one failing step never skips the others. */
async function undo(
  reviews: ReviewModuleService,
  requestId: string,
  reviewId: string | null,
  photoIds: string[],
  logger?: { error: (msg: string) => void },
): Promise<void> {
  const log = (what: string, e: unknown) => {
    try {
      logger?.error(`[reviews] undo failed: ${what}; fix it by hand: ${(e as Error)?.message ?? String(e)}`)
    } catch {
      // logging is best-effort
    }
  }
  if (photoIds.length > 0) {
    await reviewPhotoCrud(reviews)
      .deleteReviewPhotos(photoIds)
      .catch((e) => log(`photos ${photoIds.join(",")} of review ${reviewId} not deleted`, e))
  }
  if (reviewId) {
    await reviews.deleteReviews(reviewId).catch((e) => log(`review ${reviewId} not deleted`, e))
  }
  await reviews.releaseRequest(requestId).catch((e) => log(`request ${requestId} not released`, e))
}

type LoggerLike = { error: (msg: string) => void }

export function reviewHttpStatus(err: unknown): number {
  if (err instanceof MedusaError) {
    switch (err.type) {
      case MedusaError.Types.INVALID_DATA:
        return 400
      case MedusaError.Types.UNAUTHORIZED:
        return 401
      case MedusaError.Types.NOT_FOUND:
        return 404
      case MedusaError.Types.NOT_ALLOWED:
        return 409
    }
  }
  return 500
}

/**
 * Same pattern as the newsletter routes' sendError, but customer-facing: a 500
 * never shows its internal message (logged instead).
 */
export function sendReviewError(
  res: { status(code: number): { json(body: unknown): unknown } },
  err: unknown,
  logger?: LoggerLike,
): void {
  const status = reviewHttpStatus(err)
  if (status === 500) {
    try {
      const msg = err instanceof Error ? err.message : String(err)
      const stack = err instanceof Error ? err.stack : undefined
      logger?.error(`[reviews] route failed: ${msg}\n${stack ?? ""}`)
    } catch {
      // logging is best-effort
    }
    res.status(500).json({ message: REVIEW_MESSAGES.unexpected })
    return
  }
  res.status(status).json({ message: (err as Error).message })
}
