import { MedusaError } from "@medusajs/framework/utils"

import type { ProductLike } from "./review-rules"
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
