import type { MedusaResponse, MedusaStoreRequest } from "@medusajs/framework/http"

import { voucherService } from "../../../../lib/gift-voucher-orders"
import { publicVoucher } from "../../../../lib/gift-voucher-view"

/** GET /store/gift-vouchers/:token: the voucher behind a private link. */
export const GET = async (req: MedusaStoreRequest, res: MedusaResponse) => {
  const voucher = await voucherService(req.scope).findByToken(req.params.token)
  res.setHeader("Cache-Control", "private, no-store")
  if (!voucher || voucher.status === "cancelled") {
    res.status(404).json({ message: "Gift voucher not found." })
    return
  }
  res.json({ voucher: publicVoucher(voucher) })
}
