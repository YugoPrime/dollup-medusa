import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { loadDisplayId } from "../../../../../lib/review-load"
import { takeBackReviewPoints } from "../../../../../lib/review-staff"
import { sendReviewError } from "../../../../../lib/review-submit"
import { LOYALTY_MODULE } from "../../../../../modules/loyalty"
import type LoyaltyModuleService from "../../../../../modules/loyalty/service"
import { REVIEW_MODULE } from "../../../../../modules/review"
import type ReviewModuleService from "../../../../../modules/review/service"

/**
 * POST /admin/reviews/:id/take-back
 *
 * Auth: admin user (global /admin/* middleware).
 * Takes back the review's words + approved photo points not yet taken back,
 * capped at her balance (never below 0), in one adjustment
 * "Review #<n> taken back". A double click takes once. Returns `{ taken }`.
 */
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  try {
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
    const result = await takeBackReviewPoints(
      {
        reviews: req.scope.resolve<ReviewModuleService>(REVIEW_MODULE),
        loyalty: req.scope.resolve<LoyaltyModuleService>(LOYALTY_MODULE),
        loadDisplayId: (orderId) => loadDisplayId(query, orderId),
      },
      req.params.id,
    )
    res.json(result)
  } catch (err) {
    sendReviewError(res, err, req.scope.resolve("logger"))
  }
}
