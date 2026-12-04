/**
 * "How do you like your order?" email: selection, privacy rules for the items
 * it shows, the daily send, and the "photo points are in" email.
 *
 * Pure of React on purpose (the .tsx templates are not loadable in jest): the
 * template names are string literals, checked against the provider's
 * EmailTemplate enum at compile time with a type-only import.
 *
 * The request job stays behind the store-config switch `enabled_order_delivered`;
 * the photo-approved email does not.
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import type { INotificationModuleService } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

import { LOYALTY_MODULE } from "../modules/loyalty"
import type LoyaltyModuleService from "../modules/loyalty/service"
import type { EmailTemplate } from "../modules/notification-resend/service"
import { REVIEW_MODULE } from "../modules/review"
import type ReviewModuleService from "../modules/review/service"
import { STORE_CONFIG_MODULE } from "../modules/store-config"
import type StoreConfigModuleService from "../modules/store-config/service"
import { loadQueueRows, queueDepsFromScope } from "./review-load"
import { addDaysToMauritiusDate, mauritiusToday } from "./mauritius-date"
import { pointsLine } from "./review-email-copy"
import type { ReviewPhotoApprovedEmailData, ReviewRequestEmailData } from "./review-email-copy"
import { isAdminAutoLine, productKind, reviewLink, storefrontBase, type ReviewKind } from "./review-rules"
import { isSendableEmail } from "./sendable-email"
import type { QueueOrder, QueueRow } from "./review-staff"

export const REVIEW_REQUEST_TEMPLATE = "review-request" satisfies `${EmailTemplate}`
export const REVIEW_PHOTO_APPROVED_TEMPLATE = "review-photo-approved" satisfies `${EmailTemplate}`

export { pointsLine }
export type { ReviewRequestEmailData, ReviewPhotoApprovedEmailData }

/**
 * Only orders that became due in the last 3 days are emailed, so "arrived a few
 * days ago" stays true and switching the job on does not email a month of old
 * orders at once. Older due orders stay in the staff list until 7 days after
 * they became due (NEW_ASK_WINDOW_DAYS in review-rules).
 */
export const EMAIL_DUE_WINDOW_DAYS = 3

/** Recently due website rows with a sendable email that were never asked. `today` is a Mauritius date. */
export function selectEmailDue(rows: QueueRow[], today: string): QueueRow[] {
  const oldest = addDaysToMauritiusDate(today, -EMAIL_DUE_WINDOW_DAYS)
  return rows.filter(
    (r) =>
      r.website &&
      !!r.email &&
      isSendableEmail(r.email) &&
      !r.request?.asked_at &&
      !r.just_delivered &&
      r.due_date <= today &&
      r.due_date >= oldest,
  )
}

/**
 * The product lines the email may show. A private order shows none. Otherwise
 * only real product lines (never custom ones, never the admin's Delivery /
 * Discount / Adjustment lines) whose own kind is not private; a line whose
 * product is gone can't be classified, so it is dropped too. A photo order
 * shows only its photo-kind pieces. Several sizes of one product are one item.
 */
export function buildEmailItems(
  order: QueueOrder,
  kind: ReviewKind,
): ReviewRequestEmailData["items"] {
  if (kind === "private") return []
  const seen = new Set<string>()
  const items: ReviewRequestEmailData["items"] = []
  for (const line of order.items) {
    if (isAdminAutoLine(line)) continue
    if (!line.product_id || !line.product) continue
    const k = productKind(line.product)
    if (k === null || k === "private") continue
    // A photo email asks for photos: never list a lingerie / essentials piece in it.
    if (kind === "photo" && k !== "photo") continue
    if (seen.has(line.product_id)) continue
    seen.add(line.product_id)
    items.push({ title: line.title, thumbnail: line.thumbnail ?? null })
  }
  return items
}

type LoggerLike = { info(m: string): void; warn(m: string): void; error(m: string): void }

/** True when the notification carries the provider's external_id (single or array result). */
function wasSent(created: unknown): boolean {
  const first = Array.isArray(created) ? created[0] : created
  const id = (first as { external_id?: unknown } | null | undefined)?.external_id
  return typeof id === "string" && id.length > 0
}

export async function runReviewRequestEmails(
  container: MedusaContainer,
  now: Date = new Date(),
): Promise<{ sent: number; skipped: "switch_off" | null }> {
  const logger = container.resolve<LoggerLike>(ContainerRegistrationKeys.LOGGER)
  const storeConfig = container.resolve<StoreConfigModuleService>(STORE_CONFIG_MODULE)
  const settings = await storeConfig.getEmailSettings()
  if (!settings.enabled_order_delivered) {
    logger.info("[review-email] switch off, nothing sent")
    return { sent: 0, skipped: "switch_off" }
  }

  const { rows, orders } = await loadQueueRows(queueDepsFromScope(container), now)
  const due = selectEmailDue(rows, mauritiusToday(now))
  const reviews = container.resolve<ReviewModuleService>(REVIEW_MODULE)
  const notifications = container.resolve<INotificationModuleService>(Modules.NOTIFICATION)

  let sent = 0
  let failed = 0
  for (const row of due) {
    try {
      const order = orders.get(row.order_id)
      if (!order || !row.email) continue
      const request = await reviews.getOrCreateRequest(row.order_id, row.kind)
      const data: ReviewRequestEmailData = {
        firstName: order.first_name?.trim() || null,
        displayId: row.display_id,
        kind: row.kind,
        link: reviewLink(request.token),
        items: buildEmailItems(order, row.kind),
      }
      const created = await notifications.createNotifications({
        to: row.email,
        channel: "email",
        template: REVIEW_REQUEST_TEMPLATE,
        data: data as unknown as Record<string, unknown>,
      })
      // The Resend provider swallows failures and returns {} (no external_id),
      // so createNotifications resolves either way. Only a notification with an
      // external_id was really sent; otherwise leave asked_at empty and
      // tomorrow's run tries this order again.
      if (!wasSent(created)) {
        failed++
        logger.warn(`[review-email] not sent for order ${row.order_id}`)
        continue
      }
      await reviews.markAsked(request.id, "email")
      sent++
    } catch (err) {
      failed++
      logger.error(
        `[review-email] order #${row.display_id} failed: ${(err as Error)?.message ?? String(err)}`,
      )
    }
  }
  logger.info(`[review-email] sent ${sent}, failed ${failed}`)
  return { sent, skipped: null }
}

/**
 * "Your photo points are in", sent by the staff Save after photos are approved.
 * Transactional reply to the customer's own review: NOT behind the request
 * switch. Skips (logs) when the customer has no sendable email. The caller logs a throw.
 */
export async function sendPhotoApprovedEmail(
  container: { resolve<T = unknown>(key: string): T },
  a: { customerId: string; pointsAdded: number; balance: number },
): Promise<void> {
  const logger = container.resolve<LoggerLike>(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve<{
    graph(i: Record<string, unknown>): Promise<{ data: any[] }>
  }>(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "customer",
    fields: ["id", "email", "first_name"],
    filters: { id: a.customerId },
  })
  const customer = data?.[0]
  if (!customer?.email || !isSendableEmail(customer.email)) {
    logger.info(`[review-email] photo-approved: no sendable email for ${a.customerId}, skipped`)
    return
  }

  // 1 point = Rs 1 today; read the live rule (rupees per 100 points).
  let ratePer100 = 100
  let minRedeem = 150
  try {
    const settings = await container.resolve<LoyaltyModuleService>(LOYALTY_MODULE).getSettings()
    ratePer100 = settings.redeem_rate_mur_per_100_pts ?? ratePer100
    minRedeem = settings.min_redeem_points ?? minRedeem
  } catch (err) {
    logger.warn(`[review-email] photo-approved: loyalty settings unreadable (${(err as Error).message})`)
  }

  const base = storefrontBase()
  const payload: ReviewPhotoApprovedEmailData = {
    firstName: (customer.first_name as string | null)?.trim() || null,
    pointsAdded: a.pointsAdded,
    balance: a.balance,
    balanceMur: Math.floor((a.balance * ratePer100) / 100),
    minRedeem,
    minRedeemMur: Math.floor((minRedeem * ratePer100) / 100),
    shopUrl: `${base}/shop`,
  }
  await container.resolve<INotificationModuleService>(Modules.NOTIFICATION).createNotifications({
    to: customer.email,
    channel: "email",
    template: REVIEW_PHOTO_APPROVED_TEMPLATE,
    data: payload as unknown as Record<string, unknown>,
  })
}
