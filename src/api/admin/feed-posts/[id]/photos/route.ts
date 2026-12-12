import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"

import { mauritiusToday } from "../../../../../lib/mauritius-date"
import { setFeedRowPhotos, type SetFeedRowPhotosReason } from "../../../../../lib/feed-row-photos"

const STATUS: Record<SetFeedRowPhotosReason, number> = {
  bad_input: 400,
  not_found: 404,
  posted: 409,
  not_editable: 422,
  no_product: 422,
  not_on_product: 422,
}

/**
 * POST /admin/feed-posts/:id/photos { image_urls } — the Feed Planner's photo
 * picker: which of the product's photos the day posts, in order. Rules in
 * src/lib/feed-row-photos.ts.
 */
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const body = (req.body ?? {}) as { image_urls?: unknown }
  const result = await setFeedRowPhotos({
    scope: req.scope,
    feedPostId: req.params.id,
    imageUrls: body.image_urls,
    today: mauritiusToday(),
  })
  if (!result.ok) {
    // `message` mirrors `reason`: the js-sdk's FetchError only exposes `message`.
    res.status(STATUS[result.reason]).json({ ok: false, reason: result.reason, message: result.reason })
    return
  }
  res.json({ ok: true, feed_post: result.row })
}
