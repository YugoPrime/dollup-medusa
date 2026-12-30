import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import type { MedusaContainer } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import {
  addToCartWorkflow,
  createApiKeysWorkflow,
  createCartWorkflow,
  createProductsWorkflow,
  createRegionsWorkflow,
  createSalesChannelsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
} from "@medusajs/medusa/core-flows"
import { STORE_CART_FIELDS } from "./website-sunday-fixtures"

jest.setTimeout(240 * 1000)

// The Babe Trio (storefront spec 2026-12-31-babe-trio-design.md), end to end in
// a real Medusa: Rabbit Bra + adhesive bra + Boob Tape = Rs 1,000 through three
// automatic promotions (one per slot, Rs 100 / 125 / 150), website carts only,
// and the Sunday 10% never on top. The promotions here have the shape the
// storefront's scripts/babe-trio-promotion.ts sends to the live shop.
// Needs a throwaway Postgres + Redis (DB_HOST/DB_PORT/DB_USERNAME/DB_PASSWORD, REDIS_URL).

type Shop = {
  token: string
  regionId: string
  channelId: string
  rabbit: string
  rabbitB: string
  braSM: string
  braLXL: string
  tape: string
  dress: string
}

const WEBSITE_RULE = { attribute: "metadata.cart_type", operator: "eq", values: ["instock"] }

async function setupTrioShop(container: MedusaContainer): Promise<Shop> {
  const { result: [region] } = await createRegionsWorkflow(container).run({
    input: { regions: [{ name: "Mauritius", currency_code: "mur", countries: ["mu"] }] },
  })
  const { result: [channel] } = await createSalesChannelsWorkflow(container).run({
    input: { salesChannelsData: [{ name: "Web" }] },
  })
  const { result: [key] } = await createApiKeysWorkflow(container).run({
    input: { api_keys: [{ title: "store", type: "publishable", created_by: "test" }] },
  })
  await linkSalesChannelsToApiKeyWorkflow(container).run({ input: { id: key.id, add: [channel.id] } })

  const product = (title: string, amount: number, sizes: string[]) => ({
    title,
    status: "published" as const,
    options: [{ title: "Size", values: sizes }],
    sales_channels: [{ id: channel.id }],
    variants: sizes.map((size) => ({
      title: size,
      options: { Size: size },
      manage_inventory: false,
      prices: [{ amount, currency_code: "mur" }],
    })),
  })
  const { result: products } = await createProductsWorkflow(container).run({
    input: {
      products: [
        product("Rabbit Bra", 375, ["Free Size"]),
        product("Adhesive Breast Lift Pads", 375, ["S/M"]),
        product("Lace-Up Adhesive Bra", 450, ["S/M", "L/XL"]),
        product("Boob Tape", 550, ["One"]),
        product("Dress", 975, ["M"]),
      ],
    },
  })
  const byTitle = (title: string) => products.find((p) => p.title === title)!
  const [rabbit, rabbitB, bra, tape, dress] = [
    "Rabbit Bra",
    "Adhesive Breast Lift Pads",
    "Lace-Up Adhesive Bra",
    "Boob Tape",
    "Dress",
  ].map(byTitle)
  const slots = [
    { code: "BABE-TRIO-RABBIT", off: 100, ids: [rabbit.id, rabbitB.id] },
    { code: "BABE-TRIO-BRA", off: 125, ids: [bra.id] },
    { code: "BABE-TRIO-TAPE", off: 150, ids: [tape.id] },
  ]

  const promotions = container.resolve(Modules.PROMOTION)
  // The live campaign has no dates: the promotions must still apply.
  const trioCampaign = await promotions.createCampaigns({ name: "Babe Trio", campaign_identifier: "babe-trio" })
  for (const slot of slots) {
    await promotions.createPromotions({
      code: slot.code,
      type: "standard",
      is_automatic: true,
      status: "active",
      campaign_id: trioCampaign.id,
      rules: [
        WEBSITE_RULE,
        ...slots.map((s) => ({ attribute: "items.product.id", operator: "in", values: s.ids })),
      ],
      application_method: {
        type: "fixed",
        target_type: "items",
        allocation: "across",
        value: slot.off,
        currency_code: "mur",
        target_rules: [{ attribute: "items.product.id", operator: "in", values: slot.ids }],
      },
    } as never)
  }

  // A Sunday copy, open now, that leaves the trio's products out (no toys in this shop).
  const now = Date.now()
  const sunday = await promotions.createCampaigns({
    name: "Website Sunday TEST",
    campaign_identifier: "website-sunday-test",
    starts_at: new Date(now - 60 * 60 * 1000),
    ends_at: new Date(now + 60 * 60 * 1000),
  })
  await promotions.createPromotions({
    code: "WEBSITE-SUNDAY-TEST-1",
    type: "standard",
    is_automatic: true,
    status: "active",
    campaign_id: sunday.id,
    rules: [WEBSITE_RULE],
    application_method: {
      type: "percentage",
      target_type: "items",
      allocation: "across",
      value: 10,
      target_rules: [
        { attribute: "items.product.id", operator: "ne", values: slots.flatMap((s) => s.ids) },
      ],
    },
  } as never)

  const variant = (p: { variants?: { id: string; title?: string | null }[] | null }, title?: string) =>
    (title ? p.variants!.find((v) => v.title === title) : p.variants![0])!.id
  return {
    token: key.token,
    regionId: region.id,
    channelId: channel.id,
    rabbit: variant(rabbit),
    rabbitB: variant(rabbitB),
    braSM: variant(bra, "S/M"),
    braLXL: variant(bra, "L/XL"),
    tape: variant(tape),
    dress: variant(dress),
  }
}

medusaIntegrationTestRunner({
  inApp: true,
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Babe Trio", () => {
      let shop: Shop

      // One test per file: a second test in the same file trips a bullmq
      // "Connection is closed" error in the runner (see website-sunday-fixtures).
      beforeEach(async () => {
        shop = await setupTrioShop(getContainer())
      })

      /** One add after the other, as the storefront does. Returns variant id → line total, and the items total. */
      async function bag(lines: [variantId: string, quantity: number][], website = true) {
        const container = getContainer()
        const [first, ...rest] = lines
        const { result: cart } = await createCartWorkflow(container).run({
          input: {
            region_id: shop.regionId,
            sales_channel_id: shop.channelId,
            currency_code: "mur",
            ...(website ? { metadata: { cart_type: "instock" } } : {}),
            items: [{ variant_id: first[0], quantity: first[1] }],
          },
        })
        for (const [variant_id, quantity] of rest) {
          await addToCartWorkflow(container).run({ input: { cart_id: cart.id, items: [{ variant_id, quantity }] } })
        }
        const res = await api.get(`/store/carts/${cart.id}?fields=${STORE_CART_FIELDS}`, {
          headers: { "x-publishable-api-key": shop.token },
        })
        const fresh = res.data.cart as { item_total: number; items: { variant_id: string; total: number }[] }
        const totals = Object.fromEntries(fresh.items.map((i) => [i.variant_id, i.total]))
        return { totals, itemTotal: fresh.item_total }
      }

      it("three for Rs 1,000 on the website, once per order, and the Sunday 10% never on top", async () => {
        const { rabbit, rabbitB, braSM, braLXL, tape, dress } = shop

        // The three: Rs 275 + 325 + 400.
        const trio = await bag([[rabbit, 1], [braSM, 1], [tape, 1]])
        expect(trio.totals).toEqual({ [rabbit]: 275, [braSM]: 325, [tape]: 400 })
        expect(trio.itemTotal).toBe(1000)

        // The other rabbit shape counts for the rabbit slot.
        const other = await bag([[rabbitB, 1], [braSM, 1], [tape, 1]])
        expect(other.totals).toEqual({ [rabbitB]: 275, [braSM]: 325, [tape]: 400 })

        // Two of the three: full price (and no Sunday 10% on them either).
        const two = await bag([[rabbit, 1], [tape, 1]])
        expect(two.totals).toEqual({ [rabbit]: 375, [tape]: 550 })

        // A cart without the website mark (a DM order): nothing off.
        const dm = await bag([[rabbit, 1], [braSM, 1], [tape, 1]], false)
        expect(dm.totals).toEqual({ [rabbit]: 375, [braSM]: 450, [tape]: 550 })

        // Two of the same bra: one Rs 125 for the order, not one per piece.
        const twoBras = await bag([[rabbit, 1], [braSM, 2], [tape, 1]])
        expect(twoBras.totals).toEqual({ [rabbit]: 275, [braSM]: 775, [tape]: 400 })

        // Two sizes of the bra: the slot's Rs 125 is shared by the two lines.
        const twoSizes = await bag([[rabbit, 1], [braSM, 1], [braLXL, 1], [tape, 1]])
        expect(twoSizes.totals[braSM] + twoSizes.totals[braLXL]).toBe(775)
        expect(twoSizes.itemTotal).toBe(275 + 775 + 400)

        // With a dress on a Sunday: the dress gets its 10% (rounded up to Rs 98 off), the trio stays Rs 1,000.
        const withDress = await bag([[rabbit, 1], [braSM, 1], [tape, 1], [dress, 1]])
        expect(withDress.totals).toEqual({ [rabbit]: 275, [braSM]: 325, [tape]: 400, [dress]: 877 })
        expect(withDress.itemTotal).toBe(1877)

        // A trio product alone on a Sunday: no 10%.
        const alone = await bag([[tape, 1]])
        expect(alone.totals).toEqual({ [tape]: 550 })
      })
    })
  },
})
