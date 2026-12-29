import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import { voucherService } from "../../../../lib/gift-voucher-orders"
import { adminVoucher } from "../../../../lib/gift-voucher-view"

/** GET /admin/gift-vouchers/:id with the orders it paid for. */
export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const service = voucherService(req.scope)
  const voucher = await service.retrieveGiftVoucher(req.params.id)
  const uses = await service.listGiftVoucherUses({ voucher_id: voucher.id }, { order: { created_at: "ASC" }, take: 200 })
  res.json({ voucher: adminVoucher(voucher, uses) })
}
