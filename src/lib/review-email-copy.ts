/**
 * Data shapes and the shared copy of the review emails. No imports beyond a
 * type, so the email templates (bundled by `email dev`) can use it freely.
 */
import type { ReviewKind } from "./review-rules"

export type ReviewRequestEmailData = {
  firstName: string | null
  displayId: number
  kind: ReviewKind
  link: string
  items: { title: string; thumbnail: string | null }[]
}

export type ReviewPhotoApprovedEmailData = {
  firstName: string | null
  pointsAdded: number
  balance: number
  balanceMur: number
  shopUrl: string
}

/**
 * The points sentence of the request email. The one place this copy lives
 * (the owner signs the wording off). Same promise as the /photo, /words and
 * /private scripts: photo orders 25 words + 25 per photo, everything else 50.
 */
export function pointsLine(kind: ReviewKind): string {
  return kind === "photo"
    ? "25 points for your words, plus 25 for each photo of you wearing your pieces (once we have checked it)."
    : "50 points for a few words about your order."
}
