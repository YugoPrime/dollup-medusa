import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import { emailVoucher } from "../../../../../lib/gift-voucher-notify"
import { voucherService } from "../../../../../lib/gift-voucher-orders"
import { adminVoucher } from "../../../../../lib/gift-voucher-view"

/**
 * POST /admin/gift-vouchers/:id/mark-paid { payment_method }
 * The voucher starts working and is emailed to the buyer. A second press
 * neither restarts the 12 months nor sends the email again.
 */
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const method = (req.body as { payment_method?: unknown } | undefined)?.payment_method
  if (typeof method !== "string" || !method.trim()) {
    res.status(400).json({ message: "Choose how it was paid." })
    return
  }
  const { voucher, activated } = await voucherService(req.scope).activate(req.params.id, method.trim())
  const emailed = activated ? await emailVoucher(req.scope, voucher) : false
  res.json({ voucher: adminVoucher(voucher), emailed })
}
