import { MedusaError } from "@medusajs/framework/utils"

import { loadCustomerCreatedAt, loadOrderForReview, loadProductsForReview } from "../review-load"
import { productKind } from "../review-rules"

function fakeQuery(orders: any[], products: any[], customers: any[] = []) {
  return {
    graph: jest.fn(async (input: any) => {
      if (input.entity === "customer") return { data: customers.filter((c) => c.id === input.filters.id) }
      if (input.entity === "order") return { data: orders.filter((o) => o.id === input.filters.id) }
      if (input.entity === "product") {
        return { data: products.filter((p) => input.filters.id.includes(p.id)) }
      }
      throw new Error(`unexpected entity ${input.entity}`)
    }),
  }
}

const dress = { id: "prod_a", metadata: null, categories: [{ handle: "dresses", parent_category: { handle: "clothing" } }] }
const teddy = { id: "prod_ad", metadata: {}, categories: [{ handle: "teddies", parent_category: { handle: "intimates" } }] }

describe("loadProductsForReview", () => {
  it("loads many ids in one query, de-duplicated, with an explicit take", async () => {
    const q = fakeQuery([], [dress, teddy])
    const map = await loadProductsForReview(q, ["prod_a", "prod_ad", "prod_a", "", "prod_gone"])
    expect(q.graph).toHaveBeenCalledTimes(1)
    expect(q.graph.mock.calls[0][0]).toMatchObject({
      entity: "product",
      filters: { id: ["prod_a", "prod_ad", "prod_gone"] },
      pagination: { take: 3 },
    })
    expect(q.graph.mock.calls[0][0].fields).toEqual(
      expect.arrayContaining(["metadata", "categories.handle", "categories.parent_category.handle"]),
    )
    expect(productKind(map.get("prod_a")!)).toBe("photo")
    expect(productKind(map.get("prod_ad")!)).toBe("private")
    expect(map.has("prod_gone")).toBe(false)
  })

  it("makes no query for no ids", async () => {
    const q = fakeQuery([], [])
    expect((await loadProductsForReview(q, [])).size).toBe(0)
    expect(q.graph).not.toHaveBeenCalled()
  })
})

describe("loadOrderForReview", () => {
  const order = {
    id: "order_1",
    display_id: 1203,
    status: "pending",
    shipping_address: { first_name: "Anaïs", last_name: "Lebon" },
    items: [
      { title: "Satin Midi Dress", thumbnail: "https://cdn/a.jpg", product_id: "prod_a" },
      { title: "Silk Teddy", thumbnail: null, product_id: "prod_ad" },
      { title: "Hem alteration", thumbnail: null, product_id: null },
    ],
  }

  it("shapes the order with each line's product", async () => {
    const q = fakeQuery([order], [dress, teddy])
    const o = await loadOrderForReview(q, "order_1")
    expect(o).toMatchObject({ id: "order_1", display_id: 1203, first_name: "Anaïs", last_name: "Lebon" })
    expect(o.items.map((i) => (i.product ? productKind(i.product) : null))).toEqual(["photo", "private", null])
    expect(q.graph.mock.calls[0][0].fields).toEqual(
      expect.arrayContaining(["shipping_address.first_name", "items.product_id", "items.thumbnail"]),
    )
  })

  it("a missing order reads as an expired link", async () => {
    const err = await loadOrderForReview(fakeQuery([], []), "order_x").catch((e) => e)
    expect(err.type).toBe(MedusaError.Types.NOT_FOUND)
    expect(err.message).toBe("This link has expired")
  })
})

describe("loadCustomerCreatedAt", () => {
  it("returns the customer's created_at as a Date", async () => {
    const q = fakeQuery([], [], [{ id: "cus_1", created_at: "2026-11-29T09:58:00.000Z" }])
    const d = await loadCustomerCreatedAt(q, "cus_1")
    expect(d?.toISOString()).toBe("2026-11-29T09:58:00.000Z")
    expect(q.graph.mock.calls[0][0]).toMatchObject({
      entity: "customer",
      fields: ["id", "created_at"],
      filters: { id: "cus_1" },
    })
  })

  it("null for an unknown customer or a bad date", async () => {
    expect(await loadCustomerCreatedAt(fakeQuery([], [], []), "cus_x")).toBeNull()
    expect(await loadCustomerCreatedAt(fakeQuery([], [], [{ id: "cus_1", created_at: "nope" }]), "cus_1")).toBeNull()
  })
})
