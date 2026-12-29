import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"

import { orderVoucherMur } from "../../../../../lib/gift-voucher"
import { ONE_PER_ORDER } from "../../../../../modules/gift-voucher/service"
import {
  CODE_UNKNOWN,
  ORDER_CANCELLED,
  payOrderWithVoucher,
  PREORDER_REFUSED,
  takeVoucherOffOrder,
  voucherService,
} from "../../../../../lib/gift-voucher-orders"

/** POST /admin/gift-vouchers/orders/:orderId { code }: pay this order with a voucher. */
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const orderId = req.params.orderId
  const order = await req.scope.resolve(Modules.ORDER).retrieveOrder(orderId, { select: ["id", "status", "metadata"] })
  const refuse = (message: string) => void res.status(400).json({ message })
  if (order.status === "canceled") return refuse(ORDER_CANCELLED)
  if (order.metadata?.cart_type === "preorder") return refuse(PREORDER_REFUSED)
  if (orderVoucherMur(order.metadata) > 0) return refuse(ONE_PER_ORDER)

  const voucher = await voucherService(req.scope).findByCode((req.body as { code?: unknown } | undefined)?.code)
  if (!voucher) return refuse(CODE_UNKNOWN)
  const paid = await payOrderWithVoucher(req.scope, { orderId, voucherId: voucher.id })
  if (paid.usedMur === 0) return refuse("There is nothing left to pay on this order.")
  res.json({ used_mur: paid.usedMur, balance_mur: paid.balanceMur, last4: paid.last4 })
}

/**
 * DELETE: take the voucher off the order; the money goes back on it. Not on an
 * order marked paid or refunded: it would stay "paid" with that money gone.
 */
export const DELETE = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const orderId = req.params.orderId
  const order = await req.scope.resolve(Modules.ORDER).retrieveOrder(orderId, { select: ["id", "status", "metadata"] })
  const refuse = (message: string) => void res.status(400).json({ message })
  const cancelled = order.status === "canceled"
  if (!cancelled && order.metadata?.sale_type === "paid") {
    return refuse("This order is marked paid. Set it back to Not paid first, then take the voucher off.")
  }
  const refunds = order.metadata?.refunds
  if (!cancelled && Array.isArray(refunds) && refunds.some((r) => r && !r.voided)) {
    return refuse("This order has a refund, so its voucher can't come off.")
  }
  res.json({ returned_mur: await takeVoucherOffOrder(req.scope, orderId, { cancelled }) })
}
