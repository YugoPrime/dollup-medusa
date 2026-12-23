import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { STORY_PRODUCT_FIELDS, toProductLike } from "../modules/stories/product-source"
import { murPriceContext } from "./pricing-context"
import { AFTERDARK_HANDLES, stockOfProduct, type AfterDarkStock } from "./afterdark-story"

/**
 * Reads the stock of every product the After Dark stories look at, in total
 * and per colour. A dedicated query on purpose: the story product source
 * (createMedusaProductSource) drops intimates, these products included.
 * A missing or unpublished product gets no entry (treated as sold out).
 */
export function createAfterDarkStockReader(scope: {
  resolve(key: any): any
}): () => Promise<AfterDarkStock> {
  return async () => {
    const query = scope.resolve(ContainerRegistrationKeys.QUERY)
    const priceContext = await murPriceContext(query)
    const { data } = await query.graph({
      entity: "product",
      fields: STORY_PRODUCT_FIELDS,
      filters: { handle: AFTERDARK_HANDLES, status: "published" },
      pagination: { take: AFTERDARK_HANDLES.length },
      context: { variants: { calculated_price: priceContext } },
    })
    const stock: AfterDarkStock = {}
    for (const product of data as any[]) {
      const like = toProductLike(product)
      if (typeof like.handle === "string") stock[like.handle.toLowerCase()] = stockOfProduct(like.variants)
    }
    return stock
  }
}
