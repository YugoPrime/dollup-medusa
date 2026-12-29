import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import { parseVoucherRequest } from "../../../lib/gift-voucher"
import { emailVoucher } from "../../../lib/gift-voucher-notify"
import { voucherService } from "../../../lib/gift-voucher-orders"
import { adminVoucher } from "../../../lib/gift-voucher-view"

/** More unpaid requests than this are noise (or spam), and must not push out the paid ones. */
const PENDING_SHOWN = 200

/** GET /admin/gift-vouchers: every voucher that was paid or cancelled, the newest requests, and the money totals. */
export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const service = voucherService(req.scope)
  const order = { created_at: "DESC" } as const
  const [pending, others, totals] = await Promise.all([
    service.listGiftVouchers({ status: "pending" }, { order, take: PENDING_SHOWN }),
    service.listGiftVouchers({ status: ["active", "cancelled"] }, { order }),
    service.totals(),
  ])
  const vouchers = [...pending, ...others].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))
  res.json({ vouchers: vouchers.map((v) => adminVoucher(v)), totals })
}

/**
 * POST /admin/gift-vouchers: a voucher sold in a DM or in the shop. With
 * `payment_method`, the money is already in and the voucher works at once.
 */
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const parsed = parseVoucherRequest(body, "admin")
  if (!parsed.ok) {
    res.status(400).json({ field: parsed.field, message: parsed.message })
    return
  }
  const service = voucherService(req.scope)
  let voucher = await service.createRequest({ ...parsed.value, source: "admin" })
  if (typeof body.payment_method === "string" && body.payment_method.trim()) {
    voucher = (await service.activate(voucher.id, body.payment_method.trim())).voucher
  }
  const emailed = await emailVoucher(req.scope, voucher)
  res.status(201).json({ voucher: adminVoucher(voucher, []), emailed })
}
