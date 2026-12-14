import type { MedusaContainer } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import {
  createApiKeysWorkflow,
  createCartWorkflow,
  createProductsWorkflow,
  createRegionsWorkflow,
  createSalesChannelsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
} from "@medusajs/medusa/core-flows"

// Shared setup for the Website Sunday integration specs (spec 2026-12-14 §3).
// The runner wipes the database after every test, so call this in beforeEach.
// Each spec file gets its own app: running the loyalty case after another
// case in one file trips a bullmq "Connection is closed" error in the runner.

export type SundayShop = {
  token: string
  regionId: string
  channelId: string
  v975: string
  v325: string
}

export async function setupWebsiteSundayShop(container: MedusaContainer): Promise<SundayShop> {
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

  const product = (title: string, amount: number) => ({
    title,
    status: "published" as const,
    options: [{ title: "Size", values: ["M"] }],
    sales_channels: [{ id: channel.id }],
    variants: [
      {
        title: "M",
        options: { Size: "M" },
        manage_inventory: false,
        prices: [{ amount, currency_code: "mur" }],
      },
    ],
  })
  const { result: products } = await createProductsWorkflow(container).run({
    input: { products: [product("Dress 975", 975), product("Top 325", 325)] },
  })

  // A tester-style copy of the Sunday promotion, open now.
  const promotions = container.resolve(Modules.PROMOTION)
  const now = Date.now()
  const campaign = await promotions.createCampaigns({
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
    campaign_id: campaign.id,
    rules: [{ attribute: "metadata.cart_type", operator: "eq", values: ["instock"] }],
    application_method: { type: "percentage", target_type: "items", allocation: "across", value: 10 },
  })

  return {
    token: key.token,
    regionId: region.id,
    channelId: channel.id,
    v975: products[0].variants[0].id,
    v325: products[1].variants[0].id,
  }
}

export async function createShopCart(
  container: MedusaContainer,
  shop: SundayShop,
  items: { variant_id: string; quantity: number }[],
  metadata?: Record<string, unknown>,
): Promise<string> {
  const { result: cart } = await createCartWorkflow(container).run({
    input: {
      region_id: shop.regionId,
      sales_channel_id: shop.channelId,
      currency_code: "mur",
      ...(metadata ? { metadata } : {}),
      items,
    },
  })
  return cart.id
}

export const STORE_CART_FIELDS = "+total,+item_total,+items.total,*items.adjustments"
