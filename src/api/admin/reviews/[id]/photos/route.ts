import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { loadDisplayId } from "../../../../../lib/review-load"
import { decidePhotos, type DecideDeps } from "../../../../../lib/review-staff"
import { sendReviewError } from "../../../../../lib/review-submit"
import { deletePublicObject } from "../../../../../lib/sourcing/r2-upload"
import { LOYALTY_MODULE } from "../../../../../modules/loyalty"
import type LoyaltyModuleService from "../../../../../modules/loyalty/service"
import { REVIEW_MODULE } from "../../../../../modules/review"
import type ReviewModuleService from "../../../../../modules/review/service"

type ScopeLike = AuthenticatedMedusaRequest["scope"]

/**
 * TASK 6 REPLACES THIS: the "Your photo points are in" email sender
 * (templates/review-photo-approved.tsx). A no-op until the template lands;
 * decidePhotos already calls it once per save that credited something, and
 * only logs a failure (the points are in either way).
 */
function photoApprovedEmailSender(_scope: ScopeLike): DecideDeps["sendPhotoApprovedEmail"] {
  return async () => undefined
}

/** A list of non-empty strings, `[]` when missing, null when anything else. */
function idList(value: unknown): string[] | null {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) return null
  if (!value.every((v) => typeof v === "string" && v.trim() !== "")) return null
  return (value as string[]).map((v) => v.trim())
}

/**
 * POST /admin/reviews/:id/photos  { approve: [photo_id], reject: [photo_id] }
 *
 * Auth: admin user (global /admin/* middleware).
 * One Save: 25 points per newly approved photo (a photo already decided is
 * never credited again), rejected photos deleted from R2 (unless another photo
 * still uses the same object), then one "photo points are in" email if
 * anything was approved. Returns `{ approved, rejected, points }`.
 */
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const approve = idList(body.approve)
  const reject = idList(body.reject)
  if (approve === null || reject === null) {
    res.status(400).json({ message: "approve and reject must be lists of photo ids" })
    return
  }
  if (approve.length + reject.length === 0) {
    res.status(400).json({ message: "Approve or reject at least one photo" })
    return
  }
  const logger = req.scope.resolve("logger")
  try {
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
    const result = await decidePhotos(
      {
        reviews: req.scope.resolve<ReviewModuleService>(REVIEW_MODULE),
        loyalty: req.scope.resolve<LoyaltyModuleService>(LOYALTY_MODULE),
        deleteObject: deletePublicObject,
        sendPhotoApprovedEmail: photoApprovedEmailSender(req.scope),
        loadDisplayId: (orderId) => loadDisplayId(query, orderId),
        logger,
      },
      req.params.id,
      approve,
      reject,
    )
    res.json(result)
  } catch (err) {
    sendReviewError(res, err, logger)
  }
}
