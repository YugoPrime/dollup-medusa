import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"

import { LOYALTY_MODULE } from "../modules/loyalty"
import type LoyaltyModuleService from "../modules/loyalty/service"
import { REVIEW_MODULE, type ReviewDTO, type ReviewRequestDTO } from "../modules/review"
import { reviewPhotoCrud } from "../modules/review/photo-crud"
import type ReviewModuleService from "../modules/review/service"
import { mauritiusToday } from "./mauritius-date"
import { orderKind, type DueFulfillment, type ProductLike, type ReviewKind } from "./review-rules"
import {
  buildQueue,
  buildStaffReviews,
  manualDisplayIds,
  type QueueOptions,
  type QueueOrder,
  type QueueRow,
  type StaffReview,
  type StaffReviewOrder,
} from "./review-staff"
import type { OrderForReview } from "./review-submit"

/** The container's `query` (ContainerRegistrationKeys.QUERY); only `graph` is used. */
export type ReviewQuery = {
  graph: (input: any) => Promise<{ data: any[] }>
}

export const REVIEW_ORDER_FIELDS = [
  "id",
  "display_id",
  "status",
  "shipping_address.first_name",
  "shipping_address.last_name",
  "items.title",
  "items.thumbnail",
  "items.product_id",
]

export const REVIEW_PRODUCT_FIELDS = [
  "id",
  "metadata",
  "categories.handle",
  "categories.parent_category.handle",
]

type RawProduct = {
  id: string
  metadata?: Record<string, unknown> | null
  categories?: { handle?: string | null; parent_category?: { handle?: string | null } | null }[] | null
}

/**
 * Category + metadata for many products in one query (the staff queue loads
 * many orders). Deleted or unknown ids are simply missing from the map; callers
 * treat a missing product as a line with no product.
 */
export async function loadProductsForReview(
  query: ReviewQuery,
  productIds: string[],
): Promise<Map<string, ProductLike>> {
  const ids = [...new Set(productIds.filter((id): id is string => !!id))]
  const out = new Map<string, ProductLike>()
  if (ids.length === 0) return out
  const { data } = await query.graph({
    entity: "product",
    fields: REVIEW_PRODUCT_FIELDS,
    filters: { id: ids },
    // Explicit take: query.graph applies a default page size that would silently drop products.
    pagination: { take: ids.length },
  })
  for (const p of (data ?? []) as RawProduct[]) {
    out.set(p.id, {
      categories: (p.categories ?? []).map((c) => ({
        handle: c?.handle ?? null,
        parent_category: c?.parent_category ? { handle: c.parent_category.handle ?? null } : null,
      })),
      metadata: p.metadata ?? null,
    })
  }
  return out
}

type RawOrder = {
  id: string
  display_id: number
  status: string
  shipping_address?: { first_name?: string | null; last_name?: string | null } | null
  items?: ({ title?: string | null; thumbnail?: string | null; product_id?: string | null } | null)[] | null
}

/** Shapes raw order rows + loaded products into OrderForReview (pure). */
export function toOrderForReview(o: RawOrder, products: Map<string, ProductLike>): OrderForReview {
  return {
    id: o.id,
    display_id: Number(o.display_id),
    status: o.status,
    first_name: o.shipping_address?.first_name ?? null,
    last_name: o.shipping_address?.last_name ?? null,
    items: (o.items ?? []).filter(Boolean).map((i) => {
      const productId = i!.product_id ?? null
      return {
        title: i!.title ?? "",
        thumbnail: i!.thumbnail ?? null,
        product_id: productId,
        product: productId ? products.get(productId) ?? null : null,
      }
    }),
  }
}

/** The customer record's created_at, or null when there is no such customer (or no usable date). */
export async function loadCustomerCreatedAt(
  query: ReviewQuery,
  customerId: string,
): Promise<Date | null> {
  const { data } = await query.graph({
    entity: "customer",
    fields: ["id", "created_at"],
    filters: { id: customerId },
  })
  const raw = (data ?? [])[0]?.created_at
  if (!raw) return null
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? null : d
}

/** One order with its items and their products, classified by review-rules. */
export async function loadOrderForReview(
  query: ReviewQuery,
  orderId: string,
): Promise<OrderForReview> {
  const { data } = await query.graph({
    entity: "order",
    fields: REVIEW_ORDER_FIELDS,
    filters: { id: orderId },
  })
  const order = (data ?? [])[0] as RawOrder | undefined
  // Customer-facing (the review page): an order that's gone reads as a dead link.
  if (!order) throw new MedusaError(MedusaError.Types.NOT_FOUND, "This link has expired")
  const products = await loadProductsForReview(
    query,
    (order.items ?? []).map((i) => i?.product_id ?? "").filter(Boolean),
  )
  return toOrderForReview(order, products)
}

// ---------------------------------------------------------------------------
// Staff side: the "Ask for a photo" queue (also the review email job's source)
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000

/** Orders created this long ago or less are read for the queue. */
export const QUEUE_LOOKBACK_DAYS = 60

export const QUEUE_ORDER_FIELDS = [
  ...REVIEW_ORDER_FIELDS,
  "email",
  "created_at",
  "metadata",
  // DM orders keep the phone on the shipping address.
  "shipping_address.phone",
  // When it was marked delivered: the ask waits for it (reviewDueDate).
  "fulfillments.created_at",
  "fulfillments.delivered_at",
  "fulfillments.canceled_at",
]

type RawQueueOrder = RawOrder & {
  email?: string | null
  created_at?: Date | string | null
  metadata?: Record<string, unknown> | null
  shipping_address?: (RawOrder["shipping_address"] & { phone?: string | null }) | null
  fulfillments?: (DueFulfillment | null)[] | null
}

/** Raw order row + loaded products -> QueueOrder (pure). */
export function toQueueOrder(o: RawQueueOrder, products: Map<string, ProductLike>): QueueOrder {
  const created = o.created_at ? new Date(o.created_at) : null
  const phone = o.shipping_address?.phone?.trim()
  return {
    ...toOrderForReview(o, products),
    created_at:
      created && !Number.isNaN(created.getTime()) ? created.toISOString() : String(o.created_at ?? ""),
    metadata: o.metadata ?? null,
    fulfillments: o.fulfillments ?? [],
    email: o.email ?? null,
    phone: phone || null,
  }
}

/** What the queue loader reads through; the job passes the same services. */
export type QueueLoadDeps = {
  query: ReviewQuery
  reviews: Pick<ReviewModuleService, "listReviewRequests" | "listReviews">
  loyalty: Pick<LoyaltyModuleService, "listLoyaltyTransactions">
}

type ScopeLike = { resolve: (key: string) => any }

/** QueueLoadDeps from a request scope (`req.scope`) or the job's `container`. */
export function queueDepsFromScope(scope: ScopeLike): QueueLoadDeps {
  return {
    query: scope.resolve(ContainerRegistrationKeys.QUERY),
    reviews: scope.resolve(REVIEW_MODULE),
    loyalty: scope.resolve(LOYALTY_MODULE),
  }
}

/**
 * THE one loader for the staff list (GET /admin/reviews/queue) and the review
 * email job: orders created in the last 60 days (non-draft), their products in
 * one batch, the review requests and reviews of those orders, and the order
 * numbers settled by hand ("As worn by you #<n>" adjustments), then buildQueue
 * with today's Mauritius date.
 *
 * Returns the rows (oldest due first) and, for each row, its order (items with
 * titles, thumbnails and classified products; email, phone, metadata), keyed by
 * order id. The map holds row orders only.
 */
export async function loadQueueRows(
  deps: QueueLoadDeps,
  now: Date = new Date(),
  opts: QueueOptions = {},
): Promise<{ rows: QueueRow[]; orders: Map<string, QueueOrder> }> {
  const since = new Date(now.getTime() - QUEUE_LOOKBACK_DAYS * DAY_MS)
  // query.graph can't filter on metadata: narrow by date, decide in JS.
  const { data } = await deps.query.graph({
    entity: "order",
    fields: QUEUE_ORDER_FIELDS,
    filters: { created_at: { $gte: since.toISOString() }, is_draft_order: false },
  })
  const raw = ((data ?? []) as (RawQueueOrder | null)[]).filter((o): o is RawQueueOrder => !!o)
  if (raw.length === 0) return { rows: [], orders: new Map() }

  const products = await loadProductsForReview(
    deps.query,
    raw.flatMap((o) => (o.items ?? []).map((i) => i?.product_id ?? "")),
  )
  const orders = raw.map((o) => toQueueOrder(o, products))
  const orderIds = orders.map((o) => o.id)

  const [requests, reviews, manual] = await Promise.all([
    deps.reviews.listReviewRequests({ order_id: orderIds }),
    deps.reviews.listReviews({ order_id: orderIds }, { select: ["id", "order_id"] }),
    deps.loyalty.listLoyaltyTransactions(
      { type: "adjustment", reason: { $ilike: "%as worn by you%" }, created_at: { $gte: since } },
      { select: ["id", "reason"] },
    ),
  ])

  const rows = buildQueue(
    orders,
    {
      requests: requests as unknown as ReviewRequestDTO[],
      reviewedOrderIds: new Set((reviews as unknown as { order_id: string }[]).map((r) => r.order_id)),
      manualDisplayIds: manualDisplayIds((manual as unknown as { reason?: string | null }[]).map((t) => t.reason)),
    },
    mauritiusToday(now),
    opts,
  )
  const byId = new Map(orders.map((o) => [o.id, o]))
  return { rows, orders: new Map(rows.map((r) => [r.order_id, byId.get(r.order_id)!])) }
}

/** The order's display_id (ledger reasons). Staff-facing NOT_FOUND. */
export async function loadDisplayId(query: ReviewQuery, orderId: string): Promise<number> {
  const { data } = await query.graph({
    entity: "order",
    fields: ["id", "display_id"],
    filters: { id: orderId },
  })
  const order = (data ?? [])[0]
  if (!order) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found")
  return Number(order.display_id)
}

/** The review kind for a new request on this order. Staff-facing NOT_FOUND. */
export async function loadOrderKind(query: ReviewQuery, orderId: string): Promise<ReviewKind> {
  let order: OrderForReview
  try {
    order = await loadOrderForReview(query, orderId)
  } catch (err) {
    if (err instanceof MedusaError && err.type === MedusaError.Types.NOT_FOUND) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found")
    }
    throw err
  }
  return orderKind(order.items.map((i) => i.product))
}

// ---------------------------------------------------------------------------
// Staff side: submitted reviews
// ---------------------------------------------------------------------------

/** The "all" list shows this many newest reviews; "to_check" shows every review with a pending photo. */
export const STAFF_REVIEWS_LIMIT = 200

export type StaffReviewsDeps = {
  query: ReviewQuery
  reviews: ReviewModuleService
}

/**
 * GET /admin/reviews: reviews from the review module, newest first, then their
 * photos, requests (kind), orders (display_id, email) and reviewer accounts
 * (email) by id. Nothing is filtered on order fields. `to_check` = the number
 * of photos waiting for a staff check ("photos to check").
 */
export async function loadStaffReviews(
  deps: StaffReviewsDeps,
  filter: "to_check" | "all",
): Promise<{ reviews: StaffReview[]; to_check: number }> {
  const crud = reviewPhotoCrud(deps.reviews)
  const pending = await crud.listReviewPhotos({ status: "pending" }, { select: ["id", "review_id"] })
  const toCheckIds = [...new Set(pending.map((p) => p.review_id))]

  let reviews: ReviewDTO[]
  if (filter === "to_check") {
    reviews = toCheckIds.length
      ? ((await deps.reviews.listReviews(
          { id: toCheckIds },
          { order: { created_at: "DESC" } },
        )) as unknown as ReviewDTO[])
      : []
  } else {
    reviews = (await deps.reviews.listReviews(
      {},
      { order: { created_at: "DESC" }, take: STAFF_REVIEWS_LIMIT },
    )) as unknown as ReviewDTO[]
  }
  if (reviews.length === 0) return { reviews: [], to_check: pending.length }

  const reviewIds = reviews.map((r) => r.id)
  const orderIds = [...new Set(reviews.map((r) => r.order_id))]
  const customerIds = [...new Set(reviews.map((r) => r.customer_id))]
  const requestIds = [...new Set(reviews.map((r) => r.request_id))]

  const [photos, requests, orderData, customerData] = await Promise.all([
    crud.listReviewPhotos({ review_id: reviewIds }, { order: { created_at: "ASC" } }),
    deps.reviews.listReviewRequests({ id: requestIds }, { select: ["id", "kind"] }),
    deps.query.graph({
      entity: "order",
      fields: ["id", "display_id", "email", "shipping_address.phone", "shipping_address.first_name"],
      filters: { id: orderIds },
      pagination: { take: orderIds.length },
    }),
    deps.query.graph({
      entity: "customer",
      fields: ["id", "email"],
      filters: { id: customerIds },
      pagination: { take: customerIds.length },
    }),
  ])

  const orders = new Map<string, StaffReviewOrder>()
  type RawStaffOrder = {
    id: string
    display_id?: number | null
    email?: string | null
    shipping_address?: { phone?: string | null; first_name?: string | null } | null
  }
  for (const o of (orderData.data ?? []) as (RawStaffOrder | null)[]) {
    if (!o) continue
    orders.set(o.id, {
      display_id: o.display_id != null ? Number(o.display_id) : null,
      email: o.email ?? null,
      phone: o.shipping_address?.phone?.trim() || null,
      first_name: o.shipping_address?.first_name?.trim() || null,
    })
  }
  const customerEmails = new Map<string, string>()
  for (const c of (customerData.data ?? []) as { id: string; email?: string | null }[]) {
    if (c?.email) customerEmails.set(c.id, c.email)
  }

  return {
    reviews: buildStaffReviews({
      reviews,
      photos,
      requests: requests as unknown as ReviewRequestDTO[],
      orders,
      customerEmails,
    }),
    to_check: pending.length,
  }
}
