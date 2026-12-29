import { model } from "@medusajs/framework/utils"

/**
 * One gift voucher. `status` is only pending | active | cancelled: "used" and
 * "expired" are worked out from the balance and the date (lib/gift-voucher.ts).
 */
const GiftVoucher = model.define("gift_voucher", {
  id: model.id({ prefix: "gv" }).primaryKey(),
  /** Shown as GV1001: what the buyer writes on the transfer. */
  number: model.autoincrement(),
  /** What the friend types at checkout. Never sent out before it is paid. */
  code: model.text().unique(),
  /** The private page's address. */
  token: model.text().unique(),
  status: model.enum(["pending", "active", "cancelled"]).default("pending"),
  amount_mur: model.number(),
  balance_mur: model.number(),
  recipient_name: model.text().default(""),
  sender_name: model.text().default(""),
  message: model.text().default(""),
  buyer_name: model.text(),
  buyer_phone: model.text().default(""),
  buyer_email: model.text().nullable(),
  /** website | admin */
  source: model.text(),
  payment_method: model.text().nullable(),
  paid_at: model.dateTime().nullable(),
  expires_at: model.dateTime().nullable(),
  cancelled_at: model.dateTime().nullable(),
  emailed_at: model.dateTime().nullable(),
})

export default GiftVoucher
