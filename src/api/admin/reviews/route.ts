import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { loadStaffReviews } from "../../../lib/review-load"
import { sendReviewError } from "../../../lib/review-submit"
import { REVIEW_MODULE } from "../../../modules/review"
import type ReviewModuleService from "../../../modules/review/service"

/**
 * GET /admin/reviews?filter=to_check|all (default all)
 *
 * Auth: admin user (global /admin/* middleware).
 * Submitted reviews, newest first: `{ reviews: [{ id, display_id, email, phone,
 * first_name, kind, words, consent_website, consent_stories, created_at, words_points,
 * points_taken_back, photos: [{ id, product_title, url, status, points }] }],
 * to_check }`. `to_check` reviews have at least one pending photo; the
 * `to_check` count (pending photos) is always returned. Consents are always
 * true since 30 Nov (sending the review = agreeing); shown as "Agreed by
 * sending". `url` is null for a rejected photo (its R2 object is deleted).
 * `phone` / `first_name` come from the order's shipping address (null when
 * blank), for the "Ask for Facebook" WhatsApp button.
 */
export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const raw = (req.query ?? {}).filter
  const filter = raw === undefined || raw === "" ? "all" : raw
  if (filter !== "to_check" && filter !== "all") {
    res.status(400).json({ message: "filter must be to_check or all" })
    return
  }
  try {
    const result = await loadStaffReviews(
      {
        query: req.scope.resolve(ContainerRegistrationKeys.QUERY),
        reviews: req.scope.resolve<ReviewModuleService>(REVIEW_MODULE),
      },
      filter,
    )
    res.json(result)
  } catch (err) {
    sendReviewError(res, err, req.scope.resolve("logger"))
  }
}
