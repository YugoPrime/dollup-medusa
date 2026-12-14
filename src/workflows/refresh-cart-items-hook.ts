import { refreshCartItemsWorkflow } from "@medusajs/medusa/core-flows"
import { Modules } from "@medusajs/framework/utils"
import {
  adjustmentUpserts,
  roundSundayAdjustments,
  toRoundItems,
} from "../lib/website-sunday-rounding"

// Medusa allows a single handler per workflow hook: anything else that needs
// this hook must share this registration.
//
// Website Sunday (spec 2026-12-14 §3): refreshCartItemsWorkflow recomputes
// promotions, then calls this hook, then refreshes the payment collection.
// Rounding here means the bag, the payment amount and the order all carry
// whole rupees. Add-to-cart, update-cart, line-item update/delete, shipping
// method and customer transfer all run this workflow; checkout always calls
// cart.update right before cart.complete, so a cart touched only by the
// promotions route is rounded before the order exists.
refreshCartItemsWorkflow.hooks.beforeRefreshingPaymentCollection(
  async ({ input }, { container }) => {
    const cartModule = container.resolve(Modules.CART)
    const cart = await cartModule.retrieveCart(input.cart_id, {
      relations: ["items", "items.adjustments"],
    })
    const items = toRoundItems(cart)
    const updates = roundSundayAdjustments(items)
    if (!updates.length) return
    await cartModule.setLineItemAdjustments(cart.id, adjustmentUpserts(items, updates))
  },
)
