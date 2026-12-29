import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils"
import {
  addShippingMethodToCartWorkflow,
  createCartWorkflow,
  createPaymentCollectionForCartWorkflow,
  createPaymentSessionsWorkflow,
  createShippingOptionsWorkflow,
  createShippingProfilesWorkflow,
  createStockLocationsWorkflow,
  createUsersWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
} from "@medusajs/medusa/core-flows"

import { setupWebsiteSundayShop } from "./website-sunday-fixtures"

// localhost:5432 on the owner's laptop is a tunnel to the PRODUCTION database.
if (!process.env.DB_PORT || process.env.DB_PORT === "5432") {
  throw new Error("Point DB_* at a throwaway Postgres first (never port 5432).")
}

jest.setTimeout(240 * 1000)

const REQUEST = {
  amount_mur: 1000,
  recipient_name: "Anaïs",
  sender_name: "Maya",
  message: "Happy birthday",
  buyer_name: "Maya R",
  buyer_phone: "57123456",
  buyer_email: "maya@example.com",
}

// One long story in one test: the runner wipes the database between tests, and
// building a shop that can take an order is the slow part.
medusaIntegrationTestRunner({
  inApp: true,
  env: {},
  testSuite: ({ api, getContainer }) => {
    it("sells, spends and returns a gift voucher", async () => {
      const container = getContainer()
      const orders = container.resolve(Modules.ORDER)
      const shop = await setupWebsiteSundayShop(container)
      const store = { headers: { "x-publishable-api-key": shop.token } }

      // --- a shop that can take an order
      const link = container.resolve(ContainerRegistrationKeys.LINK)
      const { result: [location] } = await createStockLocationsWorkflow(container).run({
        input: { locations: [{ name: "Shop" }] },
      })
      await linkSalesChannelsToStockLocationWorkflow(container).run({ input: { id: location.id, add: [shop.channelId] } })
      await link.create({
        [Modules.STOCK_LOCATION]: { stock_location_id: location.id },
        [Modules.FULFILLMENT]: { fulfillment_provider_id: "manual_manual" },
      })
      const fulfillment = container.resolve(Modules.FULFILLMENT)
      const { result: [profile] } = await createShippingProfilesWorkflow(container).run({
        input: { data: [{ name: "Default", type: "default" }] },
      })
      const products = await container.resolve(Modules.PRODUCT).listProducts({})
      await link.create(
        products.map((p) => ({
          [Modules.PRODUCT]: { product_id: p.id },
          [Modules.FULFILLMENT]: { shipping_profile_id: profile.id },
        })),
      )
      const set = await fulfillment.createFulfillmentSets({
        name: "MU",
        type: "shipping",
        service_zones: [{ name: "MU", geo_zones: [{ country_code: "mu", type: "country" }] }],
      })
      await link.create({
        [Modules.STOCK_LOCATION]: { stock_location_id: location.id },
        [Modules.FULFILLMENT]: { fulfillment_set_id: set.id },
      })
      const { result: [option] } = await createShippingOptionsWorkflow(container).run({
        input: [
          {
            name: "Home Delivery",
            price_type: "flat",
            provider_id: "manual_manual",
            service_zone_id: set.service_zones[0].id,
            shipping_profile_id: profile.id,
            type: { label: "Home", description: "Home", code: "home" },
            prices: [{ currency_code: "mur", amount: 150 }],
          },
        ],
      })
      const address = { first_name: "Anaïs", last_name: "B", address_1: "1 Rue", city: "Curepipe", country_code: "mu", phone: "57000000" }
      /** Top 325 + delivery 150 = Rs 475. cart_type is left out, so Website Sunday stays off. */
      const newCart = async (metadata: Record<string, unknown> = {}) => {
        const { result: cart } = await createCartWorkflow(container).run({
          input: {
            region_id: shop.regionId,
            sales_channel_id: shop.channelId,
            currency_code: "mur",
            email: "anais@example.com",
            shipping_address: address,
            items: [{ variant_id: shop.v325, quantity: 1 }],
            metadata,
          },
        })
        await addShippingMethodToCartWorkflow(container).run({ input: { cart_id: cart.id, options: [{ id: option.id }] } })
        const { result: pay } = await createPaymentCollectionForCartWorkflow(container).run({ input: { cart_id: cart.id } })
        const collectionId =
          (pay as { id?: string } | undefined)?.id ??
          (await container.resolve(Modules.PAYMENT).listPaymentCollections({}, { order: { created_at: "DESC" }, take: 1 }))[0].id
        await createPaymentSessionsWorkflow(container).run({
          input: { payment_collection_id: collectionId, provider_id: "pp_system_default" },
        })
        return cart.id
      }
      const complete = (cartId: string) =>
        api.post(`/store/carts/${cartId}/complete`, {}, store).catch((e: { response: unknown }) => e.response)
      const orderOf = async (cartId: string) => {
        const res = await complete(cartId)
        expect([res.status, res.data.type, res.data.message]).toEqual([200, "order", undefined])
        const o = await orders.retrieveOrder(res.data.order.id, { select: ["id", "total", "metadata"] })
        return { id: o.id, total: Number(o.total), metadata: (o.metadata ?? {}) as Record<string, unknown> }
      }

      // --- the team's sign-in
      const { result: [user] } = await createUsersWorkflow(container).run({
        input: { users: [{ email: "team@example.com" }] },
      })
      const { jwtSecret } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig.http
      const admin = {
        headers: {
          Authorization: `Bearer ${generateJwtToken(
            { actor_id: user.id, actor_type: "user", auth_identity_id: "test", app_metadata: { user_id: user.id } },
            { secret: jwtSecret as string, expiresIn: "1h" },
          )}`,
        },
      }
      const fails = (p: Promise<unknown>) =>
        p.then(
          () => { throw new Error("expected a refusal") },
          (e: { response?: { status: number; data: { message: string } } }) => {
            if (!e.response) throw e
            return e.response
          },
        )

      // --- a customer asks for a voucher: no code until it is paid
      const bad = await fails(api.post("/store/gift-vouchers", { ...REQUEST, amount_mur: 10 }, store))
      expect(bad).toMatchObject({ status: 400, data: { field: "amount_mur" } })
      const asked = (await api.post("/store/gift-vouchers", REQUEST, store)).data.voucher
      expect(asked).toEqual({ token: expect.any(String), reference: "GV1001", amount_mur: 1000 })
      const page = async () => (await api.get(`/store/gift-vouchers/${asked.token}`, store)).data.voucher
      const unpaid = await page()
      expect(unpaid).toMatchObject({ status: "pending", code: null, recipient_name: "Anaïs" })
      expect(JSON.stringify(unpaid)).not.toMatch(/57123456|maya@example/)

      // --- only the team can mark it paid
      expect((await fails(api.get("/admin/gift-vouchers"))).status).toBe(401)
      const list = (await api.get("/admin/gift-vouchers", admin)).data
      expect(list.totals).toEqual({ pending_count: 1, sold_mur: 0, to_spend_mur: 0 })
      const { id, code } = list.vouchers[0]
      const cartId = await newCart()
      expect((await fails(api.post("/store/gift-vouchers/apply", { cart_id: cartId, code }, store))).data.message).toMatch(/isn't paid/)
      await api.post(`/admin/gift-vouchers/${id}/mark-paid`, { payment_method: "Juice / Bank Transfer" }, admin)
      expect(await page()).toMatchObject({ status: "active", code, balance_mur: 1000 })

      // --- website order: the voucher pays, the total doesn't change
      expect((await fails(api.post("/store/gift-vouchers/apply", { cart_id: cartId, code: "GIFT-2222-2222-2222" }, store))).status).toBe(400)
      const applied = await api.post("/store/gift-vouchers/apply", { cart_id: cartId, code: code.toLowerCase() }, store)
      expect(applied.data.voucher).toMatchObject({ last4: code.slice(-4), balance_mur: 1000 })
      expect((await page()).balance_mur).toBe(1000)
      const first = await orderOf(cartId)
      expect(first.total).toBe(475)
      const [{ display_id }] = await orders.listOrders({ id: first.id }, { select: ["display_id"] })
      const tracked = (await api.post("/store/orders/lookup", { display_id, phone: address.phone }, store)).data.order
      expect([tracked.item_total, tracked.shipping_total, tracked.total]).toEqual([325, 150, 475])
      expect(tracked.items[0]).toMatchObject({ quantity: 1, unit_price: 325 })
      expect(tracked.metadata.gift_voucher_mur).toBe(475)
      expect(first.metadata).toMatchObject({ gift_voucher_id: id, gift_voucher_last4: code.slice(-4), gift_voucher_mur: 475 })
      expect(first.metadata).not.toHaveProperty("gift_voucher_code")
      // The order's link must not give the code away: Rs 525 is still on it.
      const byLink = (await api.get(`/store/orders/${first.id}?fields=id,+metadata,*cart,+cart.metadata`, store)).data
      expect(JSON.stringify(byLink)).not.toContain(code)
      expect((await container.resolve(Modules.CART).retrieveCart(cartId, { select: ["id", "metadata"] })).metadata).not.toHaveProperty(
        "gift_voucher_code",
      )
      expect((await page()).balance_mur).toBe(525)

      // --- sending the same finished cart again spends nothing more
      expect((await complete(cartId)).data.order.id).toBe(first.id)
      expect((await page()).balance_mur).toBe(525)

      // --- a shopper writing the amount into the cart gets nothing for it
      const forged = await orderOf(await newCart({ gift_voucher_mur: 9999, gift_voucher_id: id, gift_voucher_returned_mur: 500 }))
      for (const key of ["gift_voucher_mur", "gift_voucher_id", "gift_voucher_returned_mur"]) {
        expect(forged.metadata).not.toHaveProperty(key)
      }
      expect((await page()).balance_mur).toBe(525)

      // --- the balance dropped after it was added: refused, not silently short
      const late = await newCart()
      await api.post("/store/gift-vouchers/apply", { cart_id: late, code }, store)
      const teamOrder = `/admin/gift-vouchers/orders/${forged.id}`
      expect((await api.post(teamOrder, { code }, admin)).data).toMatchObject({ used_mur: 475, balance_mur: 50 })
      const refused = await complete(late)
      expect(refused.status).toBe(400)
      expect(refused.data.message).toMatch(/less left on it/)
      await api.post("/store/gift-vouchers/remove", { cart_id: late }, store)
      expect((await orderOf(late)).metadata).not.toHaveProperty("gift_voucher_mur")

      // --- two bags at once with Rs 50 left: one gets it, the other is refused and can still take it off
      const pair = [await newCart(), await newCart()]
      for (const cart_id of pair) await api.post("/store/gift-vouchers/apply", { cart_id, code }, store)
      const both = await Promise.all(pair.map(complete))
      expect(both.map((r) => r.status).sort()).toEqual([200, 400])
      const loser = pair[both.findIndex((r) => r.status === 400)]
      const winner = both.find((r) => r.status === 200)!.data.order.id
      expect((await page()).balance_mur).toBe(0)
      await api.post("/store/gift-vouchers/remove", { cart_id: loser }, store)
      expect((await orderOf(loser)).metadata).not.toHaveProperty("gift_voucher_mur")
      await api.delete(`/admin/gift-vouchers/orders/${winner}`, admin)
      expect((await page()).balance_mur).toBe(50)

      // --- a pre-order ignores a voucher left on its bag, instead of getting stuck on it
      const pre = await newCart({ cart_type: "preorder", gift_voucher_code: code, gift_voucher_balance_mur: 50 })
      expect((await orderOf(pre)).metadata).toEqual({ cart_type: "preorder" })
      expect((await page()).balance_mur).toBe(50)

      // --- marked paid: the voucher can't quietly leave it
      await orders.updateOrders(forged.id, { metadata: { sale_type: "paid" } })
      expect((await fails(api.delete(teamOrder, admin))).data.message).toMatch(/marked paid/)
      await orders.updateOrders(forged.id, { metadata: { sale_type: "unpaid" } })

      // --- the team takes it off again, and it can't go on twice
      expect((await fails(api.post(teamOrder, { code }, admin))).data.message).toMatch(/already has/)
      expect((await api.delete(teamOrder, admin)).data).toEqual({ returned_mur: 475 })
      expect((await page()).balance_mur).toBe(525)

      // --- edited order: the voucher follows, even past its last day
      const service = container.resolve("gift_voucher") as { updateGiftVouchers(d: unknown): Promise<unknown> }
      await service.updateGiftVouchers({ id, expires_at: new Date(Date.now() - 1000) })
      const moved = await api.post(`/admin/gift-vouchers/orders/${first.id}/move`, { to_order_id: forged.id }, admin)
      expect(moved.data).toMatchObject({ used_mur: 475, had_mur: 475, owes_mur: 475 })
      const history = (await api.get(`/admin/gift-vouchers/${id}`, admin)).data.voucher
      expect(history.balance_mur).toBe(525)
      expect(history.uses.map((u: { amount_mur: number }) => u.amount_mur)).toEqual([-475, -475, -50, 50, 475, 475, -475])

      // --- an order without a voucher has nothing to move
      expect((await api.post(`/admin/gift-vouchers/orders/${late}/move`, {}, admin).catch((e: { response: { status: number } }) => e.response)).status).toBe(400)

      // --- cancelled order: the money comes back by itself
      await api.post(`/admin/orders/${forged.id}/cancel`, {}, admin)
      let balance = 0
      for (let i = 0; i < 40 && balance !== 1000; i++) {
        await new Promise((r) => setTimeout(r, 250))
        balance = (await page()).balance_mur
      }
      expect(balance).toBe(1000)
      const cancelled = (await orders.retrieveOrder(forged.id, { select: ["id", "metadata"] })).metadata
      expect(cancelled).toMatchObject({ gift_voucher_returned_mur: 475 })
      expect(cancelled).not.toHaveProperty("gift_voucher_mur")

      // --- nothing goes onto a cancelled order: it would never come back
      expect((await fails(api.post(teamOrder, { code }, admin))).data.message).toMatch(/cancelled/)
      const stuck = await fails(api.post(`/admin/gift-vouchers/orders/${first.id}/move`, { to_order_id: forged.id }, admin))
      expect(stuck.data.message).toMatch(/cancelled/)
      expect((await page()).balance_mur).toBe(1000)

      // --- many unpaid requests don't push paid vouchers off the team's list
      await container.resolve<{ createGiftVouchers(d: unknown[]): Promise<unknown> }>("gift_voucher").createGiftVouchers(
        Array.from({ length: 230 }, (_, i) => ({
          code: `SPAM-${i}`, token: `spam-${i}`, amount_mur: 500, balance_mur: 500, buyer_name: "x", source: "website", buyer_email: null,
        })),
      )
      const flooded = (await api.get("/admin/gift-vouchers", admin)).data
      expect(flooded.vouchers).toHaveLength(201)
      expect(flooded.vouchers.at(-1)).toMatchObject({ id, status: "active" })
      expect(flooded.totals.pending_count).toBe(230)
    })
  },
})
