import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import { CODE_UNKNOWN, voucherService } from "../../../../lib/gift-voucher-orders"
import { adminVoucher } from "../../../../lib/gift-voucher-view"
import { voucherProblem } from "../../../../modules/gift-voucher/service"

/** POST /admin/gift-vouchers/check { code }: a customer gives a code in a DM. `problem` null = it can pay. */
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const voucher = await voucherService(req.scope).findByCode((req.body as { code?: unknown } | undefined)?.code)
  if (!voucher) {
    res.status(404).json({ message: CODE_UNKNOWN })
    return
  }
  res.json({ voucher: adminVoucher(voucher), problem: voucherProblem(voucher) })
}
