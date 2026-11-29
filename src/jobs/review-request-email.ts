/**
 * Daily "How do you like your order?" email for website orders (2 days after
 * delivery, 5 for postage). Runs 06:00 UTC = 10:00 Mauritius.
 *
 * Stays silent while the store-config switch `enabled_order_delivered` is off.
 * Selection, privacy rules and the send live in src/lib/review-email.ts.
 */
import type { MedusaContainer } from "@medusajs/framework/types"

import { runReviewRequestEmails } from "../lib/review-email"

export default async function reviewRequestEmail(
  container: MedusaContainer,
): Promise<void> {
  await runReviewRequestEmails(container)
}

export const config = {
  name: "review-request-email",
  schedule: "0 6 * * *",
}
