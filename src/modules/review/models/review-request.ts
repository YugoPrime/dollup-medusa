import { model } from "@medusajs/framework/utils"

/** One review link per order. The token is the customer's only credential. */
const ReviewRequest = model
  .define("ReviewRequest", {
    id: model.id({ prefix: "revreq" }).primaryKey(),
    order_id: model.text(),
    token: model.text(),
    kind: model.enum(["photo", "words", "private"]),
    expires_at: model.dateTime(),
    asked_at: model.dateTime().nullable(),
    asked_via: model.enum(["whatsapp", "copy", "email"]).nullable(),
    reminded_at: model.dateTime().nullable(),
    skipped_at: model.dateTime().nullable(),
    used_at: model.dateTime().nullable(),
  })
  .indexes([
    { on: ["order_id"], unique: true, where: "deleted_at IS NULL" },
    { on: ["token"], unique: true, where: "deleted_at IS NULL" },
  ])

export default ReviewRequest
