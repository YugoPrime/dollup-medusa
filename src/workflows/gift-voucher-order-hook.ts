import { Modules } from "@medusajs/framework/utils"
import { StepResponse } from "@medusajs/framework/workflows-sdk"
import { completeCartWorkflow } from "@medusajs/medusa/core-flows"

import { settleCartVoucherOnOrder, undoVoucherSpend } from "../lib/gift-voucher-orders"

/**
 * Spends the shopper's voucher in the same step that creates the order, before
 * order.placed goes out, so the emails and alerts already show what is left to
 * pay. If it fails the order is undone: nobody ends up owing more than checkout showed.
 *
 * Medusa ships the orderCreated hook but leaves it out of the workflow's type.
 */
type Undo = { orderId: string; cartId: string; cartVoucher: Record<string, unknown> }
type Ctx = { container: Parameters<typeof settleCartVoucherOnOrder>[0] }
type OrderCreatedHook = (
  invoke: (input: { order_id: string; cart_id: string }, ctx: Ctx) => Promise<StepResponse<unknown, Undo | null>>,
  compensate: (undo: Undo | null | undefined, ctx: Ctx) => Promise<void>,
) => void

const { orderCreated } = completeCartWorkflow.hooks as unknown as { orderCreated: OrderCreatedHook }

orderCreated(
  async ({ order_id, cart_id }, { container }) => {
    const settled = await settleCartVoucherOnOrder(container, order_id, cart_id)
    return new StepResponse(
      settled?.paid ?? null,
      settled && { orderId: order_id, cartId: cart_id, cartVoucher: settled.cartVoucher },
    )
  },
  // Not run when the function above fails: that one cleans up after itself.
  async (undo, { container }) => {
    if (!undo) return
    await undoVoucherSpend(container, undo.orderId)
    if (Object.keys(undo.cartVoucher).length > 0) {
      await container.resolve(Modules.CART).updateCarts(undo.cartId, { metadata: undo.cartVoucher })
    }
  },
)
