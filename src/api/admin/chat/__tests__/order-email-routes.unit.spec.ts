import { CHAT_MODULE } from "../../../../modules/chat"
import { withOrderDisplayIds } from "../../../../lib/inbound-email/order-display"
import { GET as getOrderEmails } from "../orders/[orderId]/emails/route"
import { POST as postRead } from "../orders/[orderId]/emails/read/route"
import { GET as getSummary } from "../order-email-summary/route"
import { POST as postMove } from "../messages/[id]/order/route"
import { GET as getContactOrders } from "../contacts/[id]/orders/route"
import { GET as getThreadMessages } from "../threads/[id]/messages/route"

const mk = (opts: { chat?: any; orders?: any[]; params?: any; body?: any; query?: any } = {}) => {
  const chat: any = opts.chat ?? {}
  const graph = jest.fn(async (_arg: any) => ({ data: opts.orders ?? [] }))
  const scope = { resolve: (k: string) => (k === CHAT_MODULE ? chat : { graph }) }
  const req: any = { params: opts.params ?? {}, body: opts.body, query: opts.query ?? {}, scope }
  const res: any = {
    statusCode: 200,
    status: jest.fn(function (this: any, c: number) { this.statusCode = c; return this }),
    json: jest.fn(),
  }
  return { req, res, chat, graph, scope }
}

describe("withOrderDisplayIds", () => {
  it("one query.graph call for 3 messages on 2 orders", async () => {
    const { scope, graph } = mk({ orders: [{ id: "o1", display_id: 11 }, { id: "o2", display_id: 22 }] })
    const out = await withOrderDisplayIds(scope as any, [
      { id: "a", order_id: "o1" }, { id: "b", order_id: "o2" }, { id: "c", order_id: "o1" },
    ])
    expect(graph).toHaveBeenCalledTimes(1)
    expect((graph.mock.calls[0] as any)[0].filters.id.sort()).toEqual(["o1", "o2"])
    expect(out.map((m: any) => m.order_display_id)).toEqual([11, 22, 11])
  })

  it("no call when no message has an order; null display id", async () => {
    const { scope, graph } = mk()
    const out = await withOrderDisplayIds(scope as any, [{ id: "a", order_id: null }, { id: "b" }])
    expect(graph).not.toHaveBeenCalled()
    expect(out.map((m: any) => m.order_display_id)).toEqual([null, null])
  })

  it("an order id that no longer exists gets null", async () => {
    const { scope } = mk({ orders: [] })
    const out = await withOrderDisplayIds(scope as any, [{ id: "a", order_id: "gone" }])
    expect(out[0].order_display_id).toBeNull()
  })
})

describe("GET /admin/chat/orders/:orderId/emails", () => {
  it("returns thread, contact and messages with order_display_id", async () => {
    const chat = { listOrderEmails: jest.fn(async () => ({ thread: { id: "t" }, contact: { id: "c" }, messages: [{ id: "m", order_id: "o1" }] })) }
    const { req, res } = mk({ chat, params: { orderId: "o1" }, orders: [{ id: "o1", display_id: 5 }] })
    await getOrderEmails(req, res)
    expect(chat.listOrderEmails).toHaveBeenCalledWith("o1")
    expect(res.json).toHaveBeenCalledWith({
      thread: { id: "t" }, contact: { id: "c" }, messages: [{ id: "m", order_id: "o1", order_display_id: 5 }],
    })
  })

  it("order with no emails", async () => {
    const chat = { listOrderEmails: jest.fn(async () => ({ thread: null, contact: null, messages: [] })) }
    const { req, res } = mk({ chat, params: { orderId: "o1" } })
    await getOrderEmails(req, res)
    expect(res.json).toHaveBeenCalledWith({ thread: null, contact: null, messages: [] })
  })
})

describe("POST /admin/chat/orders/:orderId/emails/read", () => {
  it("marks read and returns updated", async () => {
    const chat = { markOrderEmailsRead: jest.fn(async () => ({ updated: 3 })) }
    const { req, res } = mk({ chat, params: { orderId: "o1" } })
    await postRead(req, res)
    expect(chat.markOrderEmailsRead).toHaveBeenCalledWith("o1")
    expect(res.json).toHaveBeenCalledWith({ updated: 3 })
  })
})

describe("GET /admin/chat/order-email-summary", () => {
  it("splits, trims, drops empties and dedupes", async () => {
    const chat = { countUnreadByOrder: jest.fn(async () => ({ a: { total: 1, unread: 0 }, b: { total: 0, unread: 0 } })) }
    const { req, res } = mk({ chat, query: { ids: " a, b ,,a," } })
    await getSummary(req, res)
    expect(chat.countUnreadByOrder).toHaveBeenCalledWith(["a", "b"])
    expect(res.json).toHaveBeenCalledWith({ summary: { a: { total: 1, unread: 0 }, b: { total: 0, unread: 0 } } })
  })

  it("101 ids is 400; 100 is fine", async () => {
    const chat = { countUnreadByOrder: jest.fn(async () => ({})) }
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `o${i}`).join(",")
    let r = mk({ chat, query: { ids: ids(101) } })
    await getSummary(r.req, r.res)
    expect(r.res.status).toHaveBeenCalledWith(400)
    expect(chat.countUnreadByOrder).not.toHaveBeenCalled()
    r = mk({ chat, query: { ids: ids(100) } })
    await getSummary(r.req, r.res)
    expect(chat.countUnreadByOrder).toHaveBeenCalledTimes(1)
  })

  it("no ids returns empty summary without a service call", async () => {
    const chat = { countUnreadByOrder: jest.fn() }
    for (const query of [{}, { ids: "" }, { ids: " , " }]) {
      const { req, res } = mk({ chat, query })
      await getSummary(req, res)
      expect(res.json).toHaveBeenCalledWith({ summary: {} })
    }
    expect(chat.countUnreadByOrder).not.toHaveBeenCalled()
  })
})

describe("POST /admin/chat/messages/:id/order", () => {
  const chatWith = (msg: any) => ({
    listMessages: jest.fn(async () => (msg ? [msg] : [])),
    setMessageOrder: jest.fn(async (_id: string, oid: string | null) => ({ ...msg, order_id: oid, email_meta: { ...msg.email_meta, matched_by: "manual" } })),
  })

  it("400 when order_id missing or wrong type", async () => {
    for (const body of [undefined, {}, { order_id: 5 }, { order_id: {} }, { order_id: "" }, { order_id: "  " }]) {
      const chat = chatWith({ id: "m", email_meta: {} })
      const { req, res } = mk({ chat, params: { id: "m" }, body })
      await postMove(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(chat.setMessageOrder).not.toHaveBeenCalled()
    }
  })

  it("404 for an unknown message", async () => {
    const chat = chatWith(null)
    const { req, res } = mk({ chat, params: { id: "m" }, body: { order_id: "o1" } })
    await postMove(req, res)
    expect(res.status).toHaveBeenCalledWith(404)
  })

  it("400 for a non-email message", async () => {
    const chat = chatWith({ id: "m", email_meta: null })
    const { req, res } = mk({ chat, params: { id: "m" }, body: { order_id: "o1" } })
    await postMove(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith({ error: "Only email messages can be moved" })
    expect(chat.setMessageOrder).not.toHaveBeenCalled()
  })

  it("404 when the order does not exist", async () => {
    const chat = chatWith({ id: "m", email_meta: {} })
    const { req, res } = mk({ chat, params: { id: "m" }, body: { order_id: "nope" }, orders: [] })
    await postMove(req, res)
    expect(res.status).toHaveBeenCalledWith(404)
    expect(chat.setMessageOrder).not.toHaveBeenCalled()
  })

  it("moves to an order and adds order_display_id", async () => {
    const chat = chatWith({ id: "m", email_meta: {} })
    const { req, res } = mk({ chat, params: { id: "m" }, body: { order_id: "o1" }, orders: [{ id: "o1", display_id: 42 }] })
    await postMove(req, res)
    expect(chat.setMessageOrder).toHaveBeenCalledWith("m", "o1")
    const out = res.json.mock.calls[0][0]
    expect(out.message).toMatchObject({ id: "m", order_id: "o1", order_display_id: 42, email_meta: { matched_by: "manual" } })
  })

  it("null detaches without querying orders", async () => {
    const chat = chatWith({ id: "m", email_meta: {} })
    const { req, res, graph } = mk({ chat, params: { id: "m" }, body: { order_id: null } })
    await postMove(req, res)
    expect(chat.setMessageOrder).toHaveBeenCalledWith("m", null)
    expect(graph).not.toHaveBeenCalled()
    const out = res.json.mock.calls[0][0]
    expect(out.message).toMatchObject({ order_id: null, order_display_id: null })
  })
})

describe("GET /admin/chat/contacts/:id/orders", () => {
  it("404 for an unknown contact", async () => {
    const chat = { listContacts: jest.fn(async () => []) }
    const { req, res } = mk({ chat, params: { id: "c" } })
    await getContactOrders(req, res)
    expect(res.status).toHaveBeenCalledWith(404)
  })

  it("non-email contact returns [] without querying", async () => {
    const chat = { listContacts: jest.fn(async () => [{ id: "c", channel: "messenger", external_id: "123" }]) }
    const { req, res, graph } = mk({ chat, params: { id: "c" } })
    await getContactOrders(req, res)
    expect(graph).not.toHaveBeenCalled()
    expect(res.json).toHaveBeenCalledWith({ orders: [] })
  })

  it("email contact: 10 newest, escaped $ilike, all statuses", async () => {
    const chat = { listContacts: jest.fn(async () => [{ id: "c", channel: "email", external_id: "a_b%@x.com" }]) }
    const orders = [{ id: "o1", display_id: 1, created_at: "d", status: "canceled" }]
    const { req, res, graph } = mk({ chat, params: { id: "c" }, orders })
    await getContactOrders(req, res)
    const arg: any = graph.mock.calls[0][0]
    expect(arg.entity).toBe("order")
    expect(arg.fields).toEqual(["id", "display_id", "created_at", "status"])
    expect(arg.filters).toEqual({ email: { $ilike: "a\\_b\\%@x.com" } })
    expect(arg.pagination).toEqual({ order: { created_at: "DESC" }, take: 10 })
    expect(res.json).toHaveBeenCalledWith({ orders })
  })
})

describe("GET /admin/chat/threads/:id/messages", () => {
  it("carries order_display_id", async () => {
    const chat = { listMessages: jest.fn(async () => [{ id: "m", order_id: "o1" }, { id: "n", order_id: null }]) }
    const { req, res } = mk({ chat, params: { id: "t" }, orders: [{ id: "o1", display_id: 9 }] })
    await getThreadMessages(req, res)
    expect(res.json).toHaveBeenCalledWith({
      messages: [{ id: "m", order_id: "o1", order_display_id: 9 }, { id: "n", order_id: null, order_display_id: null }],
    })
  })
})
