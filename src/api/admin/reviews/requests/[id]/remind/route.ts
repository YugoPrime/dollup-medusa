import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"

import { reviewLink } from "../../../../../../lib/review-rules"
import { sendReviewError } from "../../../../../../lib/review-submit"
import { REVIEW_MODULE, type ReviewRequestDTO } from "../../../../../../modules/review"
import type ReviewModuleService from "../../../../../../modules/review/service"

/**
 * POST /admin/reviews/requests/:id/remind
 *
 * Auth: admin user (global /admin/* middleware).
 * Staff sent the one WhatsApp reminder. Sets reminded_at (a repeat keeps the
 * first date); the row then drops off the queue. 409 if the link was never
 * sent. Returns `{ request_id, link }` for the reminder message.
 */
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  try {
    const reviews = req.scope.resolve<ReviewModuleService>(REVIEW_MODULE)
    const [row] = await reviews.listReviewRequests({ id: req.params.id }, { take: 1 })
    const request = row as unknown as ReviewRequestDTO | undefined
    if (!request) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Review request not found")
    if (!request.asked_at) {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "This link hasn't been sent yet")
    }
    if (!request.reminded_at) await reviews.markReminded(request.id)
    res.json({ request_id: request.id, link: reviewLink(request.token) })
  } catch (err) {
    sendReviewError(res, err, req.scope.resolve("logger"))
  }
}
