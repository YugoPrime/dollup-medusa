import { completeCartWorkflow } from "@medusajs/medusa/core-flows"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import { assertCartHasLoyaltyDiscount } from "./apply-loyalty-discount"
import { assertCartHasMysteryBoxDiscount } from "./apply-mystery-box-discount"
import { cartVoucherProblem } from "../lib/gift-voucher-orders"
import { escapeTelegramHtml, sendTelegram } from "../lib/telegram"
import { hasFractionalSundayDiscount, toRoundItems } from "../lib/website-sunday-rounding"

// Medusa allows a single handler per workflow hook. The loyalty, mystery-box,
// gift voucher and Website Sunday features all need a check at cart
// completion, so they share this one registration and run in sequence.
completeCartWorkflow.hooks.validate(async ({ cart }, { container }) => {
  assertCartHasLoyaltyDiscount(
    cart as Parameters<typeof assertCartHasLoyaltyDiscount>[0],
  )
  assertCartHasMysteryBoxDiscount(
    cart as Parameters<typeof assertCartHasMysteryBoxDiscount>[0],
  )

  const voucherProblem = await cartVoucherProblem(
    container,
    cart as Parameters<typeof cartVoucherProblem>[1],
  )
  if (voucherProblem) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, voucherProblem)

  // Website Sunday backstop: the refresh hook should have rounded every
  // Sunday line already. If one still carries cents, alert, but never block
  // an order whose total the shopper has already seen.
  const items = toRoundItems(cart as Parameters<typeof toRoundItems>[0])
  if (hasFractionalSundayDiscount(items)) {
    const cartId = (cart as { id?: string }).id ?? "?"
    const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
    logger.warn(`[website-sunday] cart ${cartId} completed with a Sunday discount in cents`)
    void sendTelegram(
      `⚠️ <b>Website Sunday: order placed with a discount in cents</b>\nCart ${escapeTelegramHtml(cartId)}. Check the order total and the courier amount.`,
    ).catch(() => undefined)
  }
})
