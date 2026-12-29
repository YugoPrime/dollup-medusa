import { model } from "@medusajs/framework/utils"

/**
 * Every movement on a voucher, never changed afterwards. Spent on an order =
 * negative, given back (order cancelled) = positive, so an order's net use is
 * minus the sum of its rows.
 */
const GiftVoucherUse = model.define("gift_voucher_use", {
  id: model.id({ prefix: "gvu" }).primaryKey(),
  voucher_id: model.text(),
  order_id: model.text(),
  order_display_id: model.number().nullable(),
  amount_mur: model.number(),
  balance_after_mur: model.number(),
})

export default GiftVoucherUse
