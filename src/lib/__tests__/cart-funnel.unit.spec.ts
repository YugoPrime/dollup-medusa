import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { GET } from "../../api/admin/reports/cart-funnel/route"
import { getCartFunnel, parseFromDay } from "../cart-funnel"

function makeRes() {
  const res: any = {}
  res.status = jest.fn(() => res)
  res.json = jest.fn(() => res)
  return res
}

describe("cart funnel", () => {
  const raw = jest.fn()
  const pg = { raw }

  beforeEach(() => {
    jest.clearAllMocks()
    raw.mockImplementation(async (sql: string) => {
      if (sql.includes("min(")) return { rows: [{ day: "2026-04-01" }] }
      if (sql.includes("li.product_id,")) return { rows: [{ product_id: "prod_1", carts: "4" }] }
      return { rows: [{ day: "2026-12-01", added: "12", ordered: "2" }] }
    })
  })

  it("reads days, products and the first day, as numbers", async () => {
    const f = await getCartFunnel(pg, "2026-11-01")
    expect(f).toEqual({
      from: "2026-11-01",
      days: [{ day: "2026-12-01", added: 12, ordered: 2 }],
      products: [{ product_id: "prod_1", carts: 4 }],
      first_day: "2026-04-01",
    })
    // The start day is a bound parameter, never pasted into the SQL.
    const withFrom = raw.mock.calls.filter((c) => c[1]?.[0] === "2026-11-01")
    expect(withFrom).toHaveLength(2)
    for (const [sql] of raw.mock.calls) {
      expect(sql).not.toContain("2026-11-01")
      expect(sql).not.toMatch(/\b(insert|update|delete)\b/i)
    }
  })

  it("only counts carts with something in the bag", async () => {
    await getCartFunnel(pg, "2026-11-01")
    const daysSql = raw.mock.calls.map((c) => c[0] as string).find((s) => s.includes("count(c.completed_at)"))!
    expect(daysSql).toContain("exists (select 1 from cart_line_item")
  })

  it("accepts only a real past day", () => {
    expect(parseFromDay("2026-11-01", "2026-12-06")).toBe("2026-11-01")
    expect(parseFromDay("2026-12-07", "2026-12-06")).toBeNull()
    expect(parseFromDay("2026-11-01'; drop table cart; --", "2026-12-06")).toBeNull()
    expect(parseFromDay("2026-13-45", "2026-12-06")).toBeNull()
    expect(parseFromDay("2026-02-30", "2026-12-06")).toBeNull()
    expect(parseFromDay(undefined, "2026-12-06")).toBeNull()
  })

  it("route: 400 on a bad day, else the funnel", async () => {
    const scope = {
      resolve: (key: unknown) => {
        if (key === ContainerRegistrationKeys.PG_CONNECTION) return pg
        throw new Error(`unexpected resolve ${String(key)}`)
      },
    }
    const bad = makeRes()
    await GET({ query: { from: "yesterday" }, scope } as any, bad)
    expect(bad.status).toHaveBeenCalledWith(400)
    expect(raw).not.toHaveBeenCalled()

    const ok = makeRes()
    await GET({ query: { from: "2026-11-01" }, scope } as any, ok)
    expect(ok.json).toHaveBeenCalledWith({ funnel: expect.objectContaining({ from: "2026-11-01" }) })

    const dflt = makeRes()
    await GET({ query: {}, scope } as any, dflt)
    const from = dflt.json.mock.calls[0][0].funnel.from
    expect(from).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})
