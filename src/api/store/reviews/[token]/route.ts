import type {
  MedusaResponse,
  MedusaStoreRequest,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"

import { loadCustomerCreatedAt, loadOrderForReview } from "../../../../lib/review-load"
import {
  REVIEW_MESSAGES,
  getPublicRequest,
  parseSubmitBody,
  sendReviewError,
  submitReview,
} from "../../../../lib/review-submit"
import { LOYALTY_MODULE } from "../../../../modules/loyalty"
import type LoyaltyModuleService from "../../../../modules/loyalty/service"
import { REVIEW_MODULE } from "../../../../modules/review"
import type ReviewModuleService from "../../../../modules/review/service"

/**
 * GET /store/reviews/:token — public (no sign-in): what the review page shows.
 * Private and custom lines carry no title or image. 404 for an unknown token.
 * Not rate-limited: the storefront server-renders it (one IP for everyone) and
 * the 256-bit token can't be guessed. A skipped request reads as expired.
 */
export const GET = async (req: MedusaStoreRequest, res: MedusaResponse) => {
  try {
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
    const result = await getPublicRequest(
      {
        reviews: req.scope.resolve<ReviewModuleService>(REVIEW_MODULE),
        loadOrder: (id) => loadOrderForReview(query, id),
      },
      req.params.token,
    )
    res.json(result)
  } catch (err) {
    sendReviewError(res, err, req.scope.resolve("logger"))
  }
}

/**
 * POST /store/reviews/:token — signed-in customer submits the review:
 * `{ words, photos: [{ product_id, photo_key }], consent_website, consent_stories }`.
 * Words points are credited now; photo points when staff approve.
 *
 * Auth: the /store/* router runs customer auth with allowUnauthenticated, so
 * we 401 here when there's no actor (same as /store/loyalty/me).
 */
export const POST = async (req: MedusaStoreRequest, res: MedusaResponse) => {
  try {
    const customerId = req.auth_context?.actor_id
    if (!customerId) {
      throw new MedusaError(MedusaError.Types.UNAUTHORIZED, REVIEW_MESSAGES.signIn)
    }
    const body = parseSubmitBody(req.body)
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
    const result = await submitReview(
      {
        reviews: req.scope.resolve<ReviewModuleService>(REVIEW_MODULE),
        loyalty: req.scope.resolve<LoyaltyModuleService>(LOYALTY_MODULE),
        loadOrder: (id) => loadOrderForReview(query, id),
        loadCustomerCreatedAt: (id) => loadCustomerCreatedAt(query, id),
        logger: req.scope.resolve("logger"),
      },
      { ...body, token: req.params.token, customerId },
    )
    res.json(result)
  } catch (err) {
    sendReviewError(res, err, req.scope.resolve("logger"))
  }
}
