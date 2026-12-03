import { parseCustomerSearch, searchCustomerOrders } from "../search"

type Address = { first_name?: string | null; last_name?: string | null; phone?: string | null }

const order = (id: string, created_at: string, address: Address | null, metadata: Record<string, unknown> | null = null) => ({
  id,
  display_id: Number(id.replace(/\D/g, "")) || 0,
  created_at,
  email: `${id}@example.test`,
  metadata,
  shipping_address: address
    ? { city: "Grand Baie", address_1: "Royal Road", ...address }
    : null,
})

const ids = (rows: { id: string }[]) => rows.map((r) => r.id)

describe("searchCustomerOrders", () => {
  it("finds a phone typed as digits when it is stored with spaces or +230", () => {
    const rows = searchCustomerOrders(
      [
        order("o1", "2026-07-01T08:00:00.000Z", { first_name: "Asha", phone: "5941 6359" }),
        order("o2", "2026-08-01T08:00:00.000Z", { first_name: "Asha", phone: "+230 5941 6359" }),
        order("o3", "2026-09-01T08:00:00.000Z", { first_name: "Asha", phone: "59416359" }),
        order("o4", "2026-10-01T08:00:00.000Z", { first_name: "Other", phone: "5700 1122" }),
      ],
      "59416359",
      50,
    )
    expect(ids(rows)).toEqual(["o3", "o2", "o1"])
  })

  it("matches part of a phone number", () => {
    const rows = searchCustomerOrders(
      [order("o1", "2026-07-01T08:00:00.000Z", { first_name: "Asha", phone: "+230 5941 6359" })],
      "4163",
      50,
    )
    expect(ids(rows)).toEqual(["o1"])
  })

  it("matches a name across first and last name, in any case", () => {
    const rows = searchCustomerOrders(
      [
        order("o1", "2026-07-01T08:00:00.000Z", { first_name: "Marie", last_name: "Louise", phone: "5941 6359" }),
        order("o2", "2026-07-02T08:00:00.000Z", { first_name: "Mariella", last_name: "Lou", phone: "5700 1122" }),
        order("o3", "2026-07-03T08:00:00.000Z", { first_name: "Louise", last_name: "Marie", phone: "5800 3344" }),
      ],
      "marie lou",
      50,
    )
    expect(ids(rows)).toEqual(["o1"])
  })

  it("treats the query as text, not a pattern", () => {
    const rows = searchCustomerOrders(
      [
        order("o1", "2026-07-01T08:00:00.000Z", { first_name: "a.b", phone: "5941 6359" }),
        order("o2", "2026-07-02T08:00:00.000Z", { first_name: "axb", phone: "5700 1122" }),
      ],
      "a.b",
      50,
    )
    expect(ids(rows)).toEqual(["o1"])
  })

  it("only matches phones on the digits the query contains", () => {
    const rows = searchCustomerOrders(
      [order("o1", "2026-07-01T08:00:00.000Z", { first_name: "Zoe", phone: "5941 6359" })],
      "asha",
      50,
    )
    expect(rows).toEqual([])
  })

  it("skips orders with no phone, since a customer is keyed by phone", () => {
    const rows = searchCustomerOrders(
      [
        order("o1", "2026-07-01T08:00:00.000Z", { first_name: "Asha", phone: null }),
        order("o2", "2026-07-02T08:00:00.000Z", { first_name: "Asha", phone: "n/a" }),
        order("o3", "2026-07-03T08:00:00.000Z", null),
      ],
      "asha",
      50,
    )
    expect(rows).toEqual([])
  })

  it("returns the newest matches first, up to the limit, with only what the admin reads", () => {
    const rows = searchCustomerOrders(
      [
        order("o1", "2026-07-01T08:00:00.000Z", { first_name: "Asha", last_name: "B", phone: "5941 6359" }, { pseudo: "asha.b", notes: "x" }),
        order("o2", "2026-09-01T08:00:00.000Z", { first_name: "Asha", last_name: "B", phone: "5941 6359" }, null),
        order("o3", "2026-08-01T08:00:00.000Z", { first_name: "Asha", last_name: "B", phone: "5941 6359" }, { notes: "y" }),
      ],
      "asha",
      2,
    )
    expect(rows).toEqual([
      {
        id: "o2",
        display_id: 2,
        created_at: "2026-09-01T08:00:00.000Z",
        email: "o2@example.test",
        shipping_address: { first_name: "Asha", last_name: "B", phone: "5941 6359", city: "Grand Baie", address_1: "Royal Road" },
        metadata: {},
      },
      {
        id: "o3",
        display_id: 3,
        created_at: "2026-08-01T08:00:00.000Z",
        email: "o3@example.test",
        shipping_address: { first_name: "Asha", last_name: "B", phone: "5941 6359", city: "Grand Baie", address_1: "Royal Road" },
        metadata: {},
      },
    ])
    expect(searchCustomerOrders(
      [order("o1", "2026-07-01T08:00:00.000Z", { first_name: "Asha", phone: "5941 6359" }, { pseudo: "asha.b", notes: "x" })],
      "asha",
      5,
    )[0].metadata).toEqual({ pseudo: "asha.b" })
  })
})

describe("searchCustomerOrders order number", () => {
  // query.graph's generated types call display_id a string.
  it("returns the order number as a number when it comes as text", () => {
    const rows = searchCustomerOrders(
      [{ ...order("o1", "2026-07-01T08:00:00.000Z", { first_name: "Asha", phone: "5941 6359" }), display_id: "1324" }],
      "asha",
      5,
    )
    expect(rows[0].display_id).toBe(1324)
  })

  it("returns no order number when there is none", () => {
    const rows = searchCustomerOrders(
      [{ ...order("o1", "2026-07-01T08:00:00.000Z", { first_name: "Asha", phone: "5941 6359" }), display_id: null }],
      "asha",
      5,
    )
    expect(rows[0].display_id).toBeNull()
  })
})

describe("parseCustomerSearch", () => {
  it("trims the query and defaults the limit", () => {
    expect(parseCustomerSearch({ q: "  asha " })).toEqual({ q: "asha", limit: 200 })
    expect(parseCustomerSearch({ q: "5941", limit: "20" })).toEqual({ q: "5941", limit: 20 })
  })

  it.each<[Record<string, unknown>, string]>([
    [{}, "no query"],
    [{ q: "a" }, "one character"],
    [{ q: ["asha", "b"] }, "repeated param"],
    [{ q: "x".repeat(101) }, "too long"],
    [{ q: "asha", limit: "0" }, "limit 0"],
    [{ q: "asha", limit: "501" }, "limit over 500"],
    [{ q: "asha", limit: "ten" }, "limit not a number"],
  ])("rejects %j (%s)", (query) => {
    expect(parseCustomerSearch(query)).toHaveProperty("error")
  })
})
