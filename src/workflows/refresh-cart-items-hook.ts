import { refreshCartItemsWorkflow } from "@medusajs/medusa/core-flows"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { escapeTelegramHtml, sendTelegram } from "../lib/telegram"
import { roundCartSundayDiscounts } from "../lib/website-sunday-rounding"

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
    await roundCartSundayDiscounts(input.cart_id, {
      retrieveCart: (id) => cartModule.retrieveCart(id, { relations: ["items", "items.adjustments"] }),
      setLineItemAdjustments: (id, data) => cartModule.setLineItemAdjustments(id, data),
      onError: async (err) => {
        const msg = (err as Error)?.message ?? String(err)
        container.resolve(ContainerRegistrationKeys.LOGGER).error(`[website-sunday] rounding failed for cart ${input.cart_id}: ${msg}`)
        await sendTelegram(`⚠️ <b>Website Sunday rounding failed</b>\nCart ${escapeTelegramHtml(input.cart_id)}: ${escapeTelegramHtml(msg)}\nThe cart still works; its total may show cents.`)
      },
    })
  },
)
