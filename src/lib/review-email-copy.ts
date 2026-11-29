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
  /** Live minimum points to redeem, and what that minimum is worth in Rs. */
  minRedeem: number
  minRedeemMur: number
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

/** "1830" -> "1,830" (plain string maths, same everywhere). */
function formatInt(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",")
}

/**
 * The balance sentence of the photo-approved email, following the storefront's
 * rule (balanceLine): from the redeem minimum it is money off, below it says
 * how far she is (an account under the minimum can't spend its points yet).
 */
export function balanceSentence(
  d: Pick<ReviewPhotoApprovedEmailData, "balance" | "balanceMur" | "minRedeem" | "minRedeemMur">,
): string {
  if (d.balance >= d.minRedeem) {
    return `Your balance is now ${formatInt(d.balance)} points, worth Rs ${formatInt(d.balanceMur)} off your next order.`
  }
  return `Your balance is now ${formatInt(d.balance)} points. ${formatInt(d.minRedeem - d.balance)} more points to unlock Rs ${formatInt(d.minRedeemMur)} off.`
}
