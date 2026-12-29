import type { MedusaResponse, MedusaStoreRequest } from "@medusajs/framework/http"

import { parseVoucherRequest, voucherReference } from "../../../lib/gift-voucher"
import { alertVoucherRequested, emailVoucher } from "../../../lib/gift-voucher-notify"
import { voucherService } from "../../../lib/gift-voucher-orders"

/**
 * POST /store/gift-vouchers
 * A customer asks for a voucher. It stays "pending" until the team sees the
 * transfer: nothing here hands out a working code. Rate-limited in middlewares.
 */
export const POST = async (req: MedusaStoreRequest, res: MedusaResponse) => {
  const parsed = parseVoucherRequest((req.body ?? {}) as Record<string, unknown>, "website")
  if (!parsed.ok) {
    res.status(400).json({ field: parsed.field, message: parsed.message })
    return
  }
  const voucher = await voucherService(req.scope).createRequest({ ...parsed.value, source: "website" })
  res.status(201).json({
    voucher: { token: voucher.token, reference: voucherReference(voucher.number), amount_mur: voucher.amount_mur },
  })
  // After the answer, so nobody waits on Telegram. Neither ever throws.
  await Promise.all([alertVoucherRequested(req.scope, voucher), emailVoucher(req.scope, voucher)])
}
