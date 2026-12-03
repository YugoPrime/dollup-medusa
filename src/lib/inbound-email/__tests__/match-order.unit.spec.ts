import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { CHAT_MODULE } from "../../../modules/chat"
import {
  createOrderLookup,
  extractOrderNumber,
  matchOrder,
  type OrderLookup,
} from "../match-order"

describe("extractOrderNumber", () => {
  it.each([
    ["Re: Order #1333 scheduled for delivery on 2026-12-01", 1333],
    ["Reserve your pre-order #812 — deposit due", 812],
    ["Re: Re: Order #1333 has shipped", 1333],
    ["Order # 1333 shipped", 1333],
    ["#12 is my size", null],
    ["#12345678 too long", null],
    ["no number here", null],
    [null, null],
  ])("%s -> %s", (subject, expected) => {
    expect(extractOrderNumber(subject as string | null)).toBe(expected)
  })
})

function fakeLookup(over: Partial<OrderLookup> = {}): OrderLookup {
  return {
    findOrderIdByEmailMessageIds: async () => null,
    findOrderEmailById: async () => null,
    findOrderByDisplayId: async () => null,
    findRecentOrderByEmail: async () => null,
    hasAnyOrderByEmail: async () => false,
    ...over,
  }
}

const base = {
  subject: null as string | null,
  fromAddress: "jane@example.com",
  inReplyTo: null as string | null,
  references: [] as string[],
}

describe("matchOrder", () => {
  it("matches by subject, same sender case-insensitive", async () => {
    const lookup = fakeLookup({
      findOrderByDisplayId: async () => ({ id: "order_1", email: "Jane@Example.com" }),
    })
    expect(await matchOrder(lookup, { ...base, subject: "Re: Order #1333 shipped" })).toEqual({
      kind: "order", orderId: "order_1", by: "subject", differentSender: false,
    })
  })

  it("flags a different sender", async () => {
    const lookup = fakeLookup({
      hasAnyOrderByEmail: async () => true,
      findOrderByDisplayId: async () => ({ id: "order_1", email: "other@example.com" }),
    })
    const r = await matchOrder(lookup, { ...base, subject: "Order #1333" })
    expect(r).toEqual({ kind: "order", orderId: "order_1", by: "subject", differentSender: true })
  })

  it("rule 0 (thread) wins over the subject number", async () => {
    const seen: string[][] = []
    const lookup = fakeLookup({
      findOrderIdByEmailMessageIds: async (ids) => { seen.push(ids); return "order_A" },
      findOrderByDisplayId: async () => ({ id: "order_B", email: "x@y.com" }),
    })
    const r = await matchOrder(lookup, {
      ...base, subject: "Order #1333", inReplyTo: "<a@x>", references: ["<r@x>", "<a@x>"],
    })
    expect(r).toEqual({ kind: "order", orderId: "order_A", by: "thread", differentSender: false })
    expect(seen).toEqual([["<a@x>", "<r@x>"]])
  })

  it("rule 0 (thread): same sender is not flagged", async () => {
    const lookup = fakeLookup({
      findOrderIdByEmailMessageIds: async () => "order_A",
      findOrderEmailById: async () => "Jane@Example.com",
    })
    expect(await matchOrder(lookup, { ...base, inReplyTo: "<a@x>" })).toEqual({
      kind: "order", orderId: "order_A", by: "thread", differentSender: false,
    })
  })

  it("rule 0 (thread): a different sender is flagged", async () => {
    const lookup = fakeLookup({
      findOrderIdByEmailMessageIds: async () => "order_A",
      findOrderEmailById: async () => "owner@example.com",
    })
    expect(await matchOrder(lookup, { ...base, inReplyTo: "<a@x>" })).toEqual({
      kind: "order", orderId: "order_A", by: "thread", differentSender: true,
    })
  })

  it("rule 0 (thread): an order without an email is not flagged", async () => {
    const lookup = fakeLookup({
      findOrderIdByEmailMessageIds: async () => "order_A",
      findOrderEmailById: async () => null,
    })
    expect(await matchOrder(lookup, { ...base, inReplyTo: "<a@x>" })).toMatchObject({
      by: "thread", differentSender: false,
    })
  })

  describe("rule 1 for strangers", () => {
    const subjectLookup = (over: Partial<OrderLookup> = {}) =>
      fakeLookup({
        findOrderByDisplayId: async () => ({ id: "order_1", email: "owner@example.com" }),
        ...over,
      })

    it("stranger, no reply prefix -> unknown", async () => {
      expect(await matchOrder(subjectLookup(), { ...base, subject: "Invoice #1333" })).toEqual({
        kind: "unknown",
      })
    })

    it("stranger, reply prefix -> order, different sender", async () => {
      expect(await matchOrder(subjectLookup(), { ...base, subject: "Re: Order #1333 shipped" })).toEqual({
        kind: "order", orderId: "order_1", by: "subject", differentSender: true,
      })
    })

    it("stranger, French Outlook 'RE :' prefix -> order", async () => {
      expect(await matchOrder(subjectLookup(), { ...base, subject: "RE : Commande #1333" })).toMatchObject({
        kind: "order", by: "subject", differentSender: true,
      })
    })

    it("known customer with a different order, no Re -> still matches, flagged", async () => {
      const lookup = subjectLookup({ hasAnyOrderByEmail: async () => true })
      expect(await matchOrder(lookup, { ...base, subject: "Order #1333" })).toEqual({
        kind: "order", orderId: "order_1", by: "subject", differentSender: true,
      })
    })
  })

  it("falls through when thread ids match no order", async () => {
    const lookup = fakeLookup({
      findOrderIdByEmailMessageIds: async () => null,
      findRecentOrderByEmail: async () => ({ id: "order_R" }),
    })
    const r = await matchOrder(lookup, { ...base, inReplyTo: "<a@x>" })
    expect(r).toMatchObject({ by: "recent_order", orderId: "order_R" })
  })

  it("unknown subject number falls to recent order", async () => {
    const lookup = fakeLookup({ findRecentOrderByEmail: async () => ({ id: "order_R" }) })
    expect(await matchOrder(lookup, { ...base, subject: "Order #99999" })).toEqual({
      kind: "order", orderId: "order_R", by: "recent_order", differentSender: false,
    })
  })

  it("no number, recent order", async () => {
    const lookup = fakeLookup({ findRecentOrderByEmail: async () => ({ id: "order_R" }) })
    expect(await matchOrder(lookup, base)).toEqual({
      kind: "order", orderId: "order_R", by: "recent_order", differentSender: false,
    })
  })

  it("only old orders -> customer_no_order", async () => {
    const lookup = fakeLookup({ hasAnyOrderByEmail: async () => true })
    expect(await matchOrder(lookup, base)).toEqual({ kind: "customer_no_order" })
  })

  it("stranger -> unknown", async () => {
    expect(await matchOrder(fakeLookup(), base)).toEqual({ kind: "unknown" })
  })

  it("asks for recent orders with 60 days", async () => {
    const calls: Array<[string, number]> = []
    const lookup = fakeLookup({
      findRecentOrderByEmail: async (e, d) => { calls.push([e, d]); return null },
    })
    await matchOrder(lookup, base)
    expect(calls).toEqual([["jane@example.com", 60]])
  })
})

describe("createOrderLookup", () => {
  const NOW = new Date("2026-12-03T12:00:00.000Z")

  function setup(opts: {
    orders?: Array<Record<string, unknown>>
    messages?: Array<Record<string, unknown>>
  }) {
    const graphCalls: any[] = []
    const listCalls: any[] = []
    const query = {
      graph: async (arg: any) => {
        graphCalls.push(arg)
        return { data: opts.orders ?? [] }
      },
    }
    const chat = {
      listMessages: async (filter: any, config: any) => {
        listCalls.push([filter, config])
        return opts.messages ?? []
      },
    }
    const container = {
      resolve: (key: string) => {
        if (key === ContainerRegistrationKeys.QUERY) return query
        if (key === CHAT_MODULE) return chat
        throw new Error(`unexpected ${key}`)
      },
    }
    return { lookup: createOrderLookup(container as any, { now: () => NOW }), graphCalls, listCalls }
  }

  it("findOrderByDisplayId filters on display_id", async () => {
    const { lookup, graphCalls } = setup({ orders: [{ id: "order_1", email: "a@b.com" }] })
    expect(await lookup.findOrderByDisplayId(1333)).toEqual({ id: "order_1", email: "a@b.com" })
    expect(graphCalls[0].entity).toBe("order")
    expect(graphCalls[0].filters).toEqual({ display_id: 1333 })
  })

  it("findOrderByDisplayId returns null when none", async () => {
    const { lookup } = setup({})
    expect(await lookup.findOrderByDisplayId(1)).toBeNull()
  })

  it("findRecentOrderByEmail: escaped ilike, 60-day bound, newest first, skips canceled", async () => {
    const { lookup, graphCalls } = setup({
      orders: [
        { id: "o_new_canceled", status: "canceled" },
        { id: "o_ok", status: "pending" },
        { id: "o_older", status: "pending" },
      ],
    })
    const r = await lookup.findRecentOrderByEmail("Jane_Doe%x\\y@Example.com", 60)
    expect(r).toEqual({ id: "o_ok" })
    const f = graphCalls[0].filters
    // \ % _ each get a leading backslash (negative check: backslash itself doubled)
    expect(f.email).toEqual({ $ilike: "Jane\\_Doe\\%x\\\\y@Example.com" })
    expect(f.email.$ilike).toContain("\\\\")
    expect(f.created_at).toEqual({ $gte: "2026-10-04T12:00:00.000Z" })
    expect(graphCalls[0].pagination.order).toEqual({ created_at: "DESC" })
  })

  it("findRecentOrderByEmail returns null when all canceled", async () => {
    const { lookup } = setup({ orders: [{ id: "o1", status: "canceled" }] })
    expect(await lookup.findRecentOrderByEmail("a@b.com", 60)).toBeNull()
  })

  it("hasAnyOrderByEmail: ilike, no date bound, includes canceled", async () => {
    const { lookup, graphCalls } = setup({ orders: [{ id: "o1", status: "canceled" }] })
    expect(await lookup.hasAnyOrderByEmail("a_b@c.com")).toBe(true)
    expect(graphCalls[0].filters).toEqual({ email: { $ilike: "a\\_b@c.com" } })
    const empty = setup({})
    expect(await empty.lookup.hasAnyOrderByEmail("a@b.com")).toBe(false)
  })

  it("rule 0 picks the newest message that has an order", async () => {
    const { lookup, listCalls } = setup({
      messages: [
        { id: "m1", order_id: "order_old", created_at: new Date("2026-12-01T00:00:00Z") },
        { id: "m2", order_id: null, created_at: new Date("2026-12-03T00:00:00Z") },
        { id: "m3", order_id: "order_new", created_at: new Date("2026-12-02T00:00:00Z") },
      ],
    })
    expect(await lookup.findOrderIdByEmailMessageIds(["<a@x>", "<b@x>"])).toBe("order_new")
    expect(listCalls[0][0]).toEqual({ external_id: ["<a@x>", "<b@x>"] })
  })

  it("rule 0 returns null when no message has an order or none exist", async () => {
    const a = setup({ messages: [{ id: "m1", order_id: null, created_at: new Date() }] })
    expect(await a.lookup.findOrderIdByEmailMessageIds(["<a@x>"])).toBeNull()
    const b = setup({})
    expect(await b.lookup.findOrderIdByEmailMessageIds(["<a@x>"])).toBeNull()
    expect(await b.lookup.findOrderIdByEmailMessageIds([])).toBeNull()
    // the empty-ids call must not hit the service (only the one above did)
    expect(b.listCalls).toHaveLength(1)
  })
})
