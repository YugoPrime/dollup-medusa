import type { MedusaResponse, MedusaStoreRequest } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"

import { VOUCHER_CART_KEYS } from "../../../../lib/gift-voucher-orders"

/** POST /store/gift-vouchers/remove { cart_id }: takes the voucher off the bag. */
export const POST = async (req: MedusaStoreRequest, res: MedusaResponse) => {
  const cartId = (req.body as { cart_id?: unknown } | undefined)?.cart_id
  if (typeof cartId !== "string" || !cartId) {
    res.status(400).json({ message: "cart_id is required" })
    return
  }
  const carts = req.scope.resolve(Modules.CART)
  const [cart] = await carts.listCarts({ id: cartId }, { select: ["id", "metadata", "completed_at"], take: 1 })
  if (cart && !cart.completed_at) {
    // "" is how Medusa deletes a metadata key: a missing key is kept.
    await carts.updateCarts(cart.id, {
      metadata: { ...(cart.metadata ?? {}), ...Object.fromEntries(VOUCHER_CART_KEYS.map((k) => [k, ""])) },
    })
  }
  res.json({ ok: true })
}
