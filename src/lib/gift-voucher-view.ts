import type { GiftVoucherDTO, GiftVoucherUseDTO } from "../modules/gift-voucher/service"
import { voucherPageUrl, voucherReference, voucherShareUrl, voucherStatus } from "./gift-voucher"

/**
 * What the private page may show. The code only once it works: before that
 * the buyer hasn't paid. Never the buyer's phone or email, since the friend
 * opens the same link.
 */
export function publicVoucher(v: GiftVoucherDTO) {
  const status = voucherStatus(v)
  return {
    reference: voucherReference(v.number),
    status,
    amount_mur: v.amount_mur,
    balance_mur: v.balance_mur,
    recipient_name: v.recipient_name,
    sender_name: v.sender_name,
    message: v.message,
    expires_at: v.expires_at,
    code: status === "active" ? v.code : null,
  }
}

/** Everything the team needs, for the admin page. */
export function adminVoucher(v: GiftVoucherDTO, uses?: GiftVoucherUseDTO[]) {
  return {
    ...publicVoucher(v),
    id: v.id,
    code: v.code,
    buyer_name: v.buyer_name,
    buyer_phone: v.buyer_phone,
    buyer_email: v.buyer_email,
    source: v.source,
    payment_method: v.payment_method,
    paid_at: v.paid_at,
    emailed_at: v.emailed_at,
    cancelled_at: v.cancelled_at,
    created_at: v.created_at,
    page_url: voucherPageUrl(v.token),
    share_url: voucherShareUrl(v),
    ...(uses
      ? {
          uses: uses.map((u) => ({
            id: u.id,
            order_id: u.order_id,
            order_display_id: u.order_display_id,
            amount_mur: u.amount_mur,
            balance_after_mur: u.balance_after_mur,
            created_at: u.created_at,
          })),
        }
      : {}),
  }
}
