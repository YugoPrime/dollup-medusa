import type ReviewModuleService from "./service"
import type { ReviewPhotoDTO } from "./service"

/**
 * ReviewPhoto CRUD by its RUNTIME method names. Use this, never the typed names.
 *
 * MedusaService builds method names with utils `pluralize`: "ReviewPhoto" →
 * "ReviewPhotos" (createReviewPhotos, listReviewPhotos, updateReviewPhotos,
 * deleteReviewPhotos). Its TypeScript types pluralize to "ReviewPhotoes"
 * (createReviewPhotoes ...), which don't exist at runtime: code using them
 * compiles and then crashes. A unit test pins the runtime names
 * (src/lib/__tests__/review-submit.unit.spec.ts).
 */
export type ReviewPhotoCrud = {
  createReviewPhotos(rows: Record<string, unknown>[]): Promise<ReviewPhotoDTO[]>
  listReviewPhotos(
    filters?: Record<string, unknown>,
    config?: Record<string, unknown>,
  ): Promise<ReviewPhotoDTO[]>
  updateReviewPhotos(
    data: Record<string, unknown> | Record<string, unknown>[],
  ): Promise<ReviewPhotoDTO | ReviewPhotoDTO[]>
  deleteReviewPhotos(ids: string | string[]): Promise<void>
}

export function reviewPhotoCrud(service: ReviewModuleService): ReviewPhotoCrud {
  return service as unknown as ReviewPhotoCrud
}
