import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import { moveVoucherToOrder } from "../../../../../../lib/gift-voucher-orders"

/**
 * POST /admin/gift-vouchers/orders/:orderId/move { to_order_id }
 * Editing or reopening an order makes a new one: its voucher follows it.
 */
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const to = (req.body as { to_order_id?: unknown } | undefined)?.to_order_id
  if (typeof to !== "string" || !to || to === req.params.orderId) {
    res.status(400).json({ message: "to_order_id is required" })
    return
  }
  const moved = await moveVoucherToOrder(req.scope, req.params.orderId, to)
  res.json({
    used_mur: moved?.usedMur ?? 0,
    had_mur: moved?.hadMur ?? 0,
    owes_mur: moved?.owesMur ?? 0,
    last4: moved?.last4 ?? null,
  })
}
