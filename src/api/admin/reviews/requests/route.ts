import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { loadOrderKind } from "../../../../lib/review-load"
import { reviewLink } from "../../../../lib/review-rules"
import { sendReviewError } from "../../../../lib/review-submit"
import { REVIEW_MODULE } from "../../../../modules/review"
import type ReviewModuleService from "../../../../modules/review/service"

/**
 * POST /admin/reviews/requests  { order_id, via: "whatsapp" | "copy" }
 *
 * Auth: admin user (global /admin/* middleware).
 * Staff tapped WhatsApp or Copy link on a queue row. Creates the order's
 * review request if missing, else reuses it (same link every time), and sets
 * asked_at/asked_via if still unset. Returns `{ request_id, link }`.
 */
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const orderId = typeof body.order_id === "string" ? body.order_id.trim() : ""
  if (!orderId) {
    res.status(400).json({ message: "order_id is required" })
    return
  }
  const via = body.via
  if (via !== "whatsapp" && via !== "copy") {
    res.status(400).json({ message: "via must be whatsapp or copy" })
    return
  }
  try {
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
    const reviews = req.scope.resolve<ReviewModuleService>(REVIEW_MODULE)
    const kind = await loadOrderKind(query, orderId)
    const request = await reviews.getOrCreateRequest(orderId, kind)
    await reviews.markAsked(request.id, via)
    res.json({ request_id: request.id, link: reviewLink(request.token) })
  } catch (err) {
    sendReviewError(res, err, req.scope.resolve("logger"))
  }
}
