import type {
  MedusaResponse,
  MedusaStoreRequest,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"

import { loadOrderForReview } from "../../../../../lib/review-load"
import {
  REVIEW_MESSAGES,
  preparePhotoUpload,
  sendReviewError,
} from "../../../../../lib/review-submit"
import { uploadPublicObject } from "../../../../../lib/sourcing/r2-upload"
import { REVIEW_MODULE } from "../../../../../modules/review"
import type ReviewModuleService from "../../../../../modules/review/service"

/**
 * POST /store/reviews/:token/photo — signed-in customer uploads one photo:
 * `{ product_id, content_type: "image/jpeg" | "image/png", base64 }` (≤ 2 MB
 * decoded; the page resizes to 1600 px JPEG first). Only while the link is
 * open, only for a photo-allowed product of that order. Stored under an
 * unguessable key that nothing links to until staff approve it.
 * Body limit (3mb) and rate limit are set in src/api/middlewares.ts.
 */
export const POST = async (req: MedusaStoreRequest, res: MedusaResponse) => {
  try {
    if (!req.auth_context?.actor_id) {
      throw new MedusaError(MedusaError.Types.UNAUTHORIZED, REVIEW_MESSAGES.signIn)
    }
    const body = (req.body ?? {}) as Record<string, unknown>
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
    const photo = await preparePhotoUpload(
      {
        reviews: req.scope.resolve<ReviewModuleService>(REVIEW_MODULE),
        loadOrder: (id) => loadOrderForReview(query, id),
      },
      {
        token: req.params.token,
        product_id: body.product_id,
        content_type: body.content_type,
        base64: body.base64,
      },
    )
    await uploadPublicObject({
      key: photo.key,
      body: photo.body,
      contentType: photo.contentType,
      cacheControl: photo.cacheControl, // no-store: a rejected photo must 404 at once
    })
    res.json({ photo_key: photo.key })
  } catch (err) {
    sendReviewError(res, err, req.scope.resolve("logger"))
  }
}
