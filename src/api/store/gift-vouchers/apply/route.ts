import type { MedusaResponse, MedusaStoreRequest } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"

import { voucherLast4 } from "../../../../lib/gift-voucher"
import { CODE_UNKNOWN, PREORDER_REFUSED, voucherService } from "../../../../lib/gift-voucher-orders"
import { voucherProblem } from "../../../../modules/gift-voucher/service"

/**
 * POST /store/gift-vouchers/apply { cart_id, code }
 * Puts a voucher on the bag. Nothing is spent yet: that happens as the order
 * is created (workflows/gift-voucher-order-hook.ts), so an abandoned bag never
 * holds the money. Rate-limited in middlewares.
 */
export const POST = async (req: MedusaStoreRequest, res: MedusaResponse) => {
  const body = (req.body ?? {}) as { cart_id?: unknown; code?: unknown }
  if (typeof body.cart_id !== "string" || !body.cart_id) {
    res.status(400).json({ message: "cart_id is required" })
    return
  }
  const carts = req.scope.resolve(Modules.CART)
  const [cart] = await carts.listCarts({ id: body.cart_id }, { select: ["id", "metadata", "completed_at"], take: 1 })
  if (!cart || cart.completed_at) {
    res.status(404).json({ message: "We can't find your bag. Please refresh the page." })
    return
  }
  if (cart.metadata?.cart_type === "preorder") {
    res.status(400).json({ message: PREORDER_REFUSED })
    return
  }
  const voucher = await voucherService(req.scope).findByCode(body.code)
  const problem = voucher ? voucherProblem(voucher) : CODE_UNKNOWN
  if (!voucher || problem) {
    res.status(400).json({ message: problem })
    return
  }
  await carts.updateCarts(cart.id, {
    metadata: {
      ...(cart.metadata ?? {}),
      gift_voucher_code: voucher.code,
      gift_voucher_last4: voucherLast4(voucher.code),
      gift_voucher_balance_mur: voucher.balance_mur,
    },
  })
  res.json({ voucher: { last4: voucherLast4(voucher.code), balance_mur: voucher.balance_mur, expires_at: voucher.expires_at } })
}
