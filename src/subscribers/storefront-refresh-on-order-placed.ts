import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework/subscribers"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { notifyStorefrontCatalogChanged } from "../lib/storefront-refresh"

/**
 * A website order took stock: tell the storefront to refresh its catalog
 * copies now, so the piece shows as sold within seconds instead of within
 * 5 minutes. Dormant until STOREFRONT_REFRESH_SECRET is set. Manual (DM)
 * orders emit no order.placed; their route calls the same helper.
 */
export default async function storefrontRefreshOnOrderPlaced({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  const orderId = event.data?.id
  if (!orderId) return
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  await notifyStorefrontCatalogChanged({ reason: "order.placed", orderId, logger })
}

export const config: SubscriberConfig = {
  event: "order.placed",
  context: {
    subscriberId: "storefront-refresh-on-order-placed",
  },
}
