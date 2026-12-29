import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import { emailVoucher } from "../../../../../lib/gift-voucher-notify"
import { voucherService } from "../../../../../lib/gift-voucher-orders"
import { adminVoucher } from "../../../../../lib/gift-voucher-view"

/** POST /admin/gift-vouchers/:id/email: send the buyer the email again. */
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const service = voucherService(req.scope)
  const voucher = await service.retrieveGiftVoucher(req.params.id)
  if (voucher.status === "cancelled") {
    res.status(400).json({ message: "This voucher was cancelled." })
    return
  }
  if (!(await emailVoucher(req.scope, voucher))) {
    res.status(400).json({ message: "The email couldn't be sent. Check the address, or send the WhatsApp message." })
    return
  }
  res.json({ voucher: adminVoucher(await service.retrieveGiftVoucher(voucher.id)) })
}
