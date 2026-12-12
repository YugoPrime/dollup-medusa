import type { MedusaContainer } from "@medusajs/framework/types"

import { FEED_POSTS_MODULE } from "../modules/feed-posts"
import type FeedPostsModuleService from "../modules/feed-posts/service"
import type { FeedPostDTO } from "../modules/feed-posts/service"
import { buildSnapshot } from "../modules/stories/snapshot"
import { IG_CAROUSEL_MAX, selectFeedImages } from "./feed-post-content"
import { loadGridProduct } from "./grid-planner"

/**
 * The Feed Planner's photo picker: sets which photos a day's grid post uses,
 * in the order given (e.g. the owner takes two close-ups out of a carousel).
 *
 * Only photos the 18:00 publish would keep are accepted, i.e. feed photos
 * still on the live product (`refreshGridContent` drops any other), so a
 * removed photo can also be put back. At least one photo stays, at most
 * Instagram's 10. A posted, skipped or past day, or one with no product,
 * can't change. Caption, price and sizes are untouched: the publish and the
 * preview refresh those from the live product.
 */

export type SetFeedRowPhotosReason =
  | "bad_input"
  | "not_found"
  | "posted"
  | "not_editable"
  | "no_product"
  | "not_on_product"

export type SetFeedRowPhotosResult =
  | { ok: true; row: FeedPostDTO }
  | { ok: false; reason: SetFeedRowPhotosReason }

function readUrls(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > IG_CAROUSEL_MAX) return null
  if (!value.every((u) => typeof u === "string" && u.trim() !== "")) return null
  const urls = value as string[]
  return new Set(urls).size === urls.length ? urls : null
}

export async function setFeedRowPhotos(args: {
  scope: MedusaContainer
  feedPostId: string
  imageUrls: unknown
  /** Today in Mauritius ("YYYY-MM-DD"). */
  today: string
}): Promise<SetFeedRowPhotosResult> {
  const urls = readUrls(args.imageUrls)
  if (!urls) return { ok: false, reason: "bad_input" }

  const feed = args.scope.resolve<FeedPostsModuleService>(FEED_POSTS_MODULE)
  const [row] = (await feed.listFeedPosts({ id: args.feedPostId })) as unknown as FeedPostDTO[]
  if (!row) return { ok: false, reason: "not_found" }
  if (row.status === "posted") return { ok: false, reason: "posted" }
  if (row.status === "skipped" || row.post_date < args.today || !row.product_id) {
    return { ok: false, reason: "not_editable" }
  }

  const { product } = await loadGridProduct(args.scope, row.product_id)
  if (!product) return { ok: false, reason: "no_product" }
  const live = new Set(selectFeedImages(buildSnapshot(product)))
  if (!urls.every((u) => live.has(u))) return { ok: false, reason: "not_on_product" }

  await feed.setImageUrls(row.id, urls)
  return { ok: true, row: { ...row, image_urls: urls } }
}
