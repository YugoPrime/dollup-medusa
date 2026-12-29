import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework/subscribers"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { returnOrAlert, takeVoucherOffOrder } from "../lib/gift-voucher-orders"

/** A cancelled order gives its gift voucher money back. Safe to run twice. */
export default async function giftVoucherReturnOnCancel({ event, container }: SubscriberArgs<{ id: string }>) {
  const orderId = event.data?.id
  if (!orderId) return
  const returned = await returnOrAlert(container, orderId, () =>
    takeVoucherOffOrder(container, orderId, { cancelled: true }),
  )
  if (returned) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .info(`[gift-voucher] Rs ${returned} back on the voucher of cancelled order ${orderId}`)
  }
}

export const config: SubscriberConfig = {
  event: "order.canceled",
  context: { subscriberId: "gift-voucher-return-on-order-canceled" },
}
