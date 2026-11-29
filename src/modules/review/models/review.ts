import { model } from "@medusajs/framework/utils"

const Review = model
  .define("Review", {
    id: model.id({ prefix: "rev" }).primaryKey(),
    order_id: model.text(),
    request_id: model.text(),
    customer_id: model.text(),
    words: model.text().nullable(),
    words_points: model.number().default(0),
    consent_website: model.boolean().default(false),
    consent_stories: model.boolean().default(false),
    display_name: model.text(),
    points_taken_back: model.number().default(0),
  })
  .indexes([{ on: ["order_id"], unique: true, where: "deleted_at IS NULL" }])

export default Review
