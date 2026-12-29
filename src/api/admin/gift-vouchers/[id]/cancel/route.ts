import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import { voucherService } from "../../../../../lib/gift-voucher-orders"
import { adminVoucher } from "../../../../../lib/gift-voucher-view"

/** POST /admin/gift-vouchers/:id/cancel: only while nothing has been spent from it. */
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  res.json({ voucher: adminVoucher(await voucherService(req.scope).cancelVoucher(req.params.id)) })
}
