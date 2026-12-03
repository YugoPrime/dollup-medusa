import { Modules } from "@medusajs/framework/utils"
import { CHAT_MODULE } from "../../../modules/chat"
import { linkContactToCustomer, pickCustomer } from "../link-customer"

function setup(opts: { contact?: any; customers?: any[]; createErr?: Error; updateErr?: Error } = {}) {
  const graph = jest.fn(async (args: any) => {
    if (args.entity === "chat_contact") {
      return { data: [opts.contact ?? { id: "ct_1", link_status: "unknown", customer: null }] }
    }
    return { data: opts.customers ?? [] }
  })
  const create = jest.fn(async (_a: any) => {
    if (opts.createErr) throw opts.createErr
  })
  const updateContacts = jest.fn(async (_a: any) => {
    if (opts.updateErr) throw opts.updateErr
  })
  const logger = { error: jest.fn() }
  return {
    deps: { query: { graph }, remoteLink: { create }, chat: { updateContacts }, logger },
    graph,
    create,
    updateContacts,
    logger,
  }
}

describe("pickCustomer", () => {
  it("returns null for an empty list", () => {
    expect(pickCustomer([])).toBeNull()
  })
  it("prefers a registered customer even if older", () => {
    const r = pickCustomer([
      { id: "guest_new", has_account: false, created_at: "2026-12-01T00:00:00Z" },
      { id: "reg_old", has_account: true, created_at: "2026-01-01T00:00:00Z" },
    ])
    expect(r?.id).toBe("reg_old")
  })
  it("picks the newest registered one among several", () => {
    const r = pickCustomer([
      { id: "r1", has_account: true, created_at: "2026-01-01T00:00:00Z" },
      { id: "r2", has_account: true, created_at: "2026-06-01T00:00:00Z" },
    ])
    expect(r?.id).toBe("r2")
  })
  it("picks the newest when all are guests", () => {
    const r = pickCustomer([
      { id: "g1", has_account: false, created_at: "2026-01-01T00:00:00Z" },
      { id: "g2", has_account: false, created_at: "2026-09-01T00:00:00Z" },
      { id: "g3", has_account: false, created_at: "2026-03-01T00:00:00Z" },
    ])
    expect(r?.id).toBe("g2")
  })
})

describe("linkContactToCustomer", () => {
  it("reads the link and customers with exact args, then links and marks auto", async () => {
    const s = setup({ customers: [{ id: "cus_1", has_account: true, created_at: "2026-01-01T00:00:00Z" }] })
    await linkContactToCustomer(s.deps, "ct_1", "Jane.Doe@Example.com")
    expect(s.graph).toHaveBeenNthCalledWith(1, {
      entity: "chat_contact",
      fields: ["id", "link_status", "customer.id"],
      filters: { id: "ct_1" },
    })
    expect(s.graph).toHaveBeenNthCalledWith(2, {
      entity: "customer",
      fields: ["id", "has_account", "created_at"],
      filters: { email: { $ilike: "Jane.Doe@Example.com" } },
      pagination: { order: { created_at: "DESC" }, take: 20 },
    })
    expect(s.create).toHaveBeenCalledTimes(1)
    expect(s.create).toHaveBeenCalledWith({
      [CHAT_MODULE]: { chat_contact_id: "ct_1" },
      [Modules.CUSTOMER]: { customer_id: "cus_1" },
    })
    expect(s.updateContacts).toHaveBeenCalledWith({ id: "ct_1", link_status: "auto" })
  })

  it("escapes LIKE wildcards in the email", async () => {
    const s = setup()
    await linkContactToCustomer(s.deps, "ct_1", "a_b%c@example.com")
    expect(s.graph.mock.calls[1][0].filters).toEqual({ email: { $ilike: "a\\_b\\%c@example.com" } })
  })

  it("does not link an already-linked contact", async () => {
    const s = setup({ contact: { id: "ct_1", link_status: "auto", customer: { id: "cus_9" } } })
    await linkContactToCustomer(s.deps, "ct_1", "x@example.com")
    expect(s.graph).toHaveBeenCalledTimes(1)
    expect(s.create).not.toHaveBeenCalled()
    expect(s.updateContacts).not.toHaveBeenCalled()
  })

  it("repairs link_status when a link exists but the status is not auto/manual", async () => {
    const s = setup({ contact: { id: "ct_1", link_status: "unknown", customer: { id: "cus_9" } } })
    await linkContactToCustomer(s.deps, "ct_1", "x@example.com")
    expect(s.create).not.toHaveBeenCalled()
    expect(s.updateContacts).toHaveBeenCalledWith({ id: "ct_1", link_status: "auto" })
  })

  it("leaves a manual status alone", async () => {
    const s = setup({ contact: { id: "ct_1", link_status: "manual", customer: { id: "cus_9" } } })
    await linkContactToCustomer(s.deps, "ct_1", "x@example.com")
    expect(s.updateContacts).not.toHaveBeenCalled()
  })

  it("does nothing and does not throw when there is no customer", async () => {
    const s = setup({ customers: [] })
    await expect(linkContactToCustomer(s.deps, "ct_1", "x@example.com")).resolves.toBeUndefined()
    expect(s.create).not.toHaveBeenCalled()
    expect(s.logger.error).not.toHaveBeenCalled()
  })

  it("logs, never throws, when remoteLink.create fails", async () => {
    const s = setup({ customers: [{ id: "cus_1" }], createErr: new Error("link down") })
    await expect(linkContactToCustomer(s.deps, "ct_1", "x@example.com")).resolves.toBeUndefined()
    expect(s.logger.error).toHaveBeenCalledWith(expect.stringContaining("link down"))
    expect(s.updateContacts).not.toHaveBeenCalled()
  })

  it("logs, never throws, when updateContacts fails after a link; next run repairs", async () => {
    const s = setup({ customers: [{ id: "cus_1" }], updateErr: new Error("db blip") })
    await expect(linkContactToCustomer(s.deps, "ct_1", "x@example.com")).resolves.toBeUndefined()
    expect(s.create).toHaveBeenCalledTimes(1)
    expect(s.logger.error).toHaveBeenCalledWith(expect.stringContaining("db blip"))
  })

  it("logs when the query throws", async () => {
    const s = setup()
    s.graph.mockRejectedValueOnce(new Error("query down"))
    await expect(linkContactToCustomer(s.deps, "ct_1", "x@example.com")).resolves.toBeUndefined()
    expect(s.logger.error).toHaveBeenCalledWith(expect.stringContaining("query down"))
  })
})
