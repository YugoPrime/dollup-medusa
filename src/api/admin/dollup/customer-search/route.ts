import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { parseCustomerSearch, searchCustomerOrders } from "./search"

/**
 * GET /admin/dollup/customer-search?q=<name or phone digits>[&limit=200]
 *
 * Orders whose shipping name contains `q`, or whose phone digits contain the
 * digits of `q`, across every order, newest first. dollup-admin groups them
 * by phone into customers (searchCustomers).
 *
 * Reads only the order's identity fields and shipping address through
 * query.graph, unlike /admin/orders, which loads items and totals per order.
 */
export const GET = async (
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
) => {
  const parsed = parseCustomerSearch(req.query as Record<string, unknown>)
  if ("error" in parsed) {
    res.status(400).json({ message: parsed.error })
    return
  }

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "order",
    fields: [
      "id",
      "display_id",
      "created_at",
      "email",
      "metadata",
      "shipping_address.first_name",
      "shipping_address.last_name",
      "shipping_address.phone",
      "shipping_address.city",
      "shipping_address.address_1",
    ],
  })
  const orders = (data ?? []).filter(
    (o): o is NonNullable<typeof o> => o != null,
  )
  res.json({ orders: searchCustomerOrders(orders, parsed.q, parsed.limit) })
}
