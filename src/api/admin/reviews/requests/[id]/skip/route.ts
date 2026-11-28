import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"

import { loadOrderKind } from "../../../../../../lib/review-load"
import { sendReviewError } from "../../../../../../lib/review-submit"
import { REVIEW_MODULE, type ReviewRequestDTO } from "../../../../../../modules/review"
import type ReviewModuleService from "../../../../../../modules/review/service"

/**
 * POST /admin/reviews/requests/:id/skip   body: {} or { order_id }
 *
 * Auth: admin user (global /admin/* middleware).
 * Staff skip an order (unhappy customer, or settled by hand before launch):
 * sets skipped_at, the row drops off the queue and the link reads as expired.
 * A row with no request yet sends `{ order_id }` (any `:id`, e.g. `new`): the
 * request is created (not marked asked) and skipped. Returns `{ request_id }`.
 */
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  if (body.order_id !== undefined && (typeof body.order_id !== "string" || !body.order_id.trim())) {
    res.status(400).json({ message: "order_id must be an order id" })
    return
  }
  const orderId = typeof body.order_id === "string" ? body.order_id.trim() : ""
  try {
    const reviews = req.scope.resolve<ReviewModuleService>(REVIEW_MODULE)
    const [row] = await reviews.listReviewRequests({ id: req.params.id }, { take: 1 })
    let request = row as unknown as ReviewRequestDTO | undefined
    if (request && orderId && request.order_id !== orderId) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "order_id doesn't match this request")
    }
    if (!request) {
      if (!orderId) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Review request not found")
      const kind = await loadOrderKind(req.scope.resolve(ContainerRegistrationKeys.QUERY), orderId)
      request = await reviews.getOrCreateRequest(orderId, kind)
    }
    await reviews.skipRequest(request.id)
    res.json({ request_id: request.id })
  } catch (err) {
    sendReviewError(res, err, req.scope.resolve("logger"))
  }
}
