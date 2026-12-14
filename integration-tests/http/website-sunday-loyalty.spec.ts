import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import type { CreateLineItemAdjustmentDTO } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import { updateCartWorkflow } from "@medusajs/medusa/core-flows"
import {
  STORE_CART_FIELDS,
  createShopCart,
  setupWebsiteSundayShop,
} from "./website-sunday-fixtures"

jest.setTimeout(240 * 1000)

// The rounding hook rewrites the cart's line adjustments through
// setLineItemAdjustments, which deletes every adjustment it is not given.
// A Doll Rewards redemption (uncoded, provider "loyalty") must survive it.
medusaIntegrationTestRunner({
  inApp: true,
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Website Sunday rounding keeps Doll Rewards", () => {
      it("rounds after a cart update and keeps the uncoded loyalty adjustment", async () => {
        const container = getContainer()
        const shop = await setupWebsiteSundayShop(container)
        const cartId = await createShopCart(container, shop, [{ variant_id: shop.v975, quantity: 1 }], {
          cart_type: "instock",
        })
        const cartModule = container.resolve(Modules.CART)
        const withItems = await cartModule.retrieveCart(cartId, { relations: ["items"] })
        await cartModule.addLineItemAdjustments([
          {
            item_id: withItems.items![0].id,
            amount: 50,
            provider_id: "loyalty",
            description: "Doll Rewards redemption",
          },
          // Uncoded on purpose, like apply-loyalty-discount.ts (the DTO types code as required).
        ] as unknown as CreateLineItemAdjustmentDTO[])
        await updateCartWorkflow(container).run({ input: { id: cartId, email: "test@example.com" } })

        const res = await api.get(`/store/carts/${cartId}?fields=${STORE_CART_FIELDS}`, {
          headers: { "x-publishable-api-key": shop.token },
        })
        const item = res.data.cart.items[0]
        const pairs = item.adjustments.map((a: { code: string | null; amount: number }) => [a.code, a.amount])
        expect(pairs).toEqual(expect.arrayContaining([["WEBSITE-SUNDAY-TEST-1", 98], [null, 50]]))
        expect(item.total).toBe(975 - 98 - 50)
      })
    })
  },
})
