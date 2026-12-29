import type { INotificationModuleService, MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

import { ADMIN_PUSH_MODULE } from "../modules/admin-push"
import type AdminPushModuleService from "../modules/admin-push/service"
import type { GiftVoucherDTO } from "../modules/gift-voucher/service"
import { formatRs, voucherPageUrl, voucherReference, voucherShareUrl } from "./gift-voucher"
import { voucherService } from "./gift-voucher-orders"
import { isSendableEmail } from "./sendable-email"
import { escapeTelegramHtml, sendTelegram } from "./telegram"
import { getAdminUrl, isWebPushConfigured, sendWebPush } from "./web-push"

/**
 * The buyer's email: how to pay (pending) or the voucher itself (active).
 * False when there is no address to send to; a failed send is logged, never
 * thrown, because the voucher itself is already saved.
 */
export async function emailVoucher(container: MedusaContainer, v: GiftVoucherDTO): Promise<boolean> {
  if (!v.buyer_email || !isSendableEmail(v.buyer_email)) return false
  const ready = v.status === "active"
  try {
    await container.resolve<INotificationModuleService>(Modules.NOTIFICATION).createNotifications({
      to: v.buyer_email,
      channel: "email",
      // EmailTemplate.GIFT_VOUCHER_*: written out so this file doesn't pull in
      // every email template (as in jobs that only need the rule).
      template: ready ? "gift-voucher-ready" : "gift-voucher-requested",
      data: {
        storefrontUrl: (process.env.STOREFRONT_URL ?? "https://dollupboutique.com").replace(/\/+$/, ""),
        reference: voucherReference(v.number),
        amountMur: v.amount_mur,
        buyerName: v.buyer_name,
        recipientName: v.recipient_name,
        senderName: v.sender_name,
        message: v.message,
        pageUrl: voucherPageUrl(v.token),
        ...(ready ? { code: v.code, expiresAt: v.expires_at, shareUrl: voucherShareUrl(v) } : {}),
      },
    })
    if (ready) await voucherService(container).updateGiftVouchers({ id: v.id, emailed_at: new Date() })
    return true
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`[gift-voucher] email for ${voucherReference(v.number)} failed: ${(err as Error)?.message ?? err}`)
    return false
  }
}

/** Tells the team a website customer asked for a voucher, so they watch for the transfer. */
export async function alertVoucherRequested(container: MedusaContainer, v: GiftVoucherDTO): Promise<void> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const reference = voucherReference(v.number)
  const url = `${getAdminUrl()}/gift-vouchers`
  try {
    const sent = await sendTelegram(
      [
        `🎁 <b>GIFT VOUCHER ${reference} · ${formatRs(v.amount_mur)}</b>`,
        "",
        `👤 ${escapeTelegramHtml(v.buyer_name)}${v.buyer_phone ? ` · 📞 ${escapeTelegramHtml(v.buyer_phone)}` : ""}`,
        v.recipient_name ? `💝 For ${escapeTelegramHtml(v.recipient_name)}` : "",
        "",
        "Waiting for payment. Mark it paid once the money is in, and the voucher goes out.",
        `🔗 <a href="${url}">Open gift vouchers</a>`,
      ]
        .filter((l, i, all) => l !== "" || all[i - 1] !== "")
        .join("\n"),
    )
    if (!sent.ok && !("skipped" in sent)) logger.error(`[gift-voucher] telegram for ${reference}: HTTP ${sent.status}`)

    if (isWebPushConfigured()) {
      const push = container.resolve<AdminPushModuleService>(ADMIN_PUSH_MODULE)
      const payload = {
        title: `Gift voucher ${reference} · ${formatRs(v.amount_mur)}`,
        body: `${v.buyer_name} · waiting for payment`,
        url,
        tag: `gift-voucher-${v.id}`,
      }
      await Promise.all(
        (await push.listAll()).map(async (s) => {
          const r = await sendWebPush(logger, { endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, payload)
          if (!r.ok && r.gone) await push.removeByEndpoint(s.endpoint)
        }),
      )
    }
  } catch (err) {
    logger.error(`[gift-voucher] alert for ${reference} failed: ${(err as Error)?.message ?? err}`)
  }
}
