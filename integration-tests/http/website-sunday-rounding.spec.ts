import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { addToCartWorkflow, updateCartWorkflow } from "@medusajs/medusa/core-flows"
import {
  STORE_CART_FIELDS,
  createShopCart,
  setupWebsiteSundayShop,
  type SundayShop,
} from "./website-sunday-fixtures"

jest.setTimeout(240 * 1000)

// Website Sunday whole-rupee rounding (spec 2026-12-14 §3), end to end in a
// real Medusa: promotion module → refreshCartItemsWorkflow → our hook →
// store API totals. Needs a throwaway Postgres + Redis (DB_HOST/DB_PORT/
// DB_USERNAME/DB_PASSWORD, REDIS_URL).
medusaIntegrationTestRunner({
  inApp: true,
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Website Sunday rounding", () => {
      let shop: SundayShop

      // One test per file: a second test in the same file trips a bullmq
      // "Connection is closed" error in the runner (see website-sunday-fixtures).
      beforeEach(async () => {
        shop = await setupWebsiteSundayShop(getContainer())
      })

      async function storeCart(id: string) {
        const res = await api.get(`/store/carts/${id}?fields=${STORE_CART_FIELDS}`, {
          headers: { "x-publishable-api-key": shop.token },
        })
        return res.data.cart
      }

      it("each line rounds up (Rs 975 → 877, Rs 325 → 292); a DM cart gets nothing", async () => {
        const container = getContainer()
        const cartId = await createShopCart(container, shop, [{ variant_id: shop.v975, quantity: 1 }], {
          cart_type: "instock",
        })
        await addToCartWorkflow(container).run({
          input: { cart_id: cartId, items: [{ variant_id: shop.v325, quantity: 1 }] },
        })
        const fresh = await storeCart(cartId)
        const byPrice = (p: number) => fresh.items.find((i: { unit_price: number }) => i.unit_price === p)
        expect(byPrice(975).total).toBe(877)
        expect(byPrice(325).total).toBe(292)
        expect(fresh.item_total).toBe(877 + 292)
        expect(Number.isInteger(fresh.total)).toBe(true)

        // Same shop, a cart without the website mark (a DM order): nothing off.
        const dmId = await createShopCart(container, shop, [{ variant_id: shop.v975, quantity: 1 }])
        await updateCartWorkflow(container).run({ input: { id: dmId, email: "dm@example.com" } })
        const dm = await storeCart(dmId)
        expect(dm.items[0].total).toBe(975)
      })

    })
  },
})
