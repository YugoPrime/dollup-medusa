import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"

import { loadQueueRows, queueDepsFromScope } from "../../../../lib/review-load"
import { sendReviewError } from "../../../../lib/review-submit"

/**
 * GET /admin/reviews/queue
 *
 * Auth: admin user (global /admin/* middleware).
 * The "Ask for a photo" list: `{ rows: QueueRow[] }`, oldest due first
 * (src/lib/review-staff.ts). Same loader as the review email job, so the list
 * and the job always agree on what is due. The list also gets orders marked
 * delivered but not due yet (`just_delivered`), so staff can ask early.
 */
export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  try {
    const { rows } = await loadQueueRows(queueDepsFromScope(req.scope), new Date(), { justDelivered: true })
    res.json({ rows })
  } catch (err) {
    sendReviewError(res, err, req.scope.resolve("logger"))
  }
}
