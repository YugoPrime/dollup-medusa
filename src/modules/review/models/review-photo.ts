import { model } from "@medusajs/framework/utils"

const ReviewPhoto = model
  .define("ReviewPhoto", {
    id: model.id({ prefix: "revph" }).primaryKey(),
    review_id: model.text(),
    product_id: model.text(),
    product_title: model.text(),
    photo_key: model.text(),
    status: model.enum(["pending", "approved", "rejected"]).default("pending"),
    points: model.number().default(0),
    decided_at: model.dateTime().nullable(),
  })
  .indexes([
    {
      on: ["review_id", "product_id"],
      unique: true,
      where: "deleted_at IS NULL",
    },
  ])

export default ReviewPhoto
