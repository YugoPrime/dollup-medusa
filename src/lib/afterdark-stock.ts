import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { STORY_PRODUCT_FIELDS, toProductLike } from "../modules/stories/product-source"
import { murPriceContext } from "./pricing-context"
import {
  AFTERDARK_PRODUCT_HANDLE,
  stockByColour,
  type AfterDarkStock,
} from "./afterdark-story"

/**
 * Reads IS2393's stock per colour. A dedicated query on purpose: the story
 * product source (createMedusaProductSource) drops intimates, IS2393 included.
 * Returns null when the product is missing or unpublished.
 */
export function createAfterDarkStockReader(scope: {
  resolve(key: any): any
}): () => Promise<AfterDarkStock | null> {
  return async () => {
    const query = scope.resolve(ContainerRegistrationKeys.QUERY)
    const priceContext = await murPriceContext(query)
    const { data } = await query.graph({
      entity: "product",
      fields: STORY_PRODUCT_FIELDS,
      filters: { handle: AFTERDARK_PRODUCT_HANDLE, status: "published" },
      pagination: { take: 1 },
      context: { variants: { calculated_price: priceContext } },
    })
    const product = (data as any[])[0]
    if (!product) return null
    return stockByColour(toProductLike(product).variants)
  }
}
