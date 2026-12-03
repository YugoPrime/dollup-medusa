import { POST } from "../route"

const mk = (body: any) => {
  const chat: any = {
    markThreadRead: jest.fn(async () => ({ id: "t1", unread_count: 0 })),
    listThreads: jest.fn(async () => [{ id: "t1", status: "open" }]),
    updateThreads: jest.fn(async (p: any) => ({ id: "t1", ...p })),
  }
  const req: any = { params: { id: "t1" }, body, scope: { resolve: () => chat } }
  const res: any = { json: jest.fn() }
  return { req, res, chat }
}

describe("thread patch", () => {
  it("unread_count 0 calls markThreadRead, not a direct patch", async () => {
    const { req, res, chat } = mk({ unread_count: 0 })
    await POST(req, res)
    expect(chat.markThreadRead).toHaveBeenCalledWith("t1")
    expect(chat.updateThreads).not.toHaveBeenCalled()
    expect(res.json).toHaveBeenCalledWith({ thread: { id: "t1", unread_count: 0 } })
  })

  it("handles unread_count 0 and status together", async () => {
    const { req, res, chat } = mk({ unread_count: 0, status: "closed" })
    await POST(req, res)
    expect(chat.markThreadRead).toHaveBeenCalledWith("t1")
    expect(chat.updateThreads).toHaveBeenCalledWith({ id: "t1", status: "closed" })
  })

  it("status only keeps the old patch", async () => {
    const { req, res, chat } = mk({ status: "snoozed" })
    await POST(req, res)
    expect(chat.markThreadRead).not.toHaveBeenCalled()
    expect(chat.updateThreads).toHaveBeenCalledWith({ id: "t1", status: "snoozed" })
  })

  it("non-zero unread_count patches directly", async () => {
    const { req, res, chat } = mk({ unread_count: 3 })
    await POST(req, res)
    expect(chat.markThreadRead).not.toHaveBeenCalled()
    expect(chat.updateThreads).toHaveBeenCalledWith({ id: "t1", unread_count: 3 })
  })

  it("empty body returns the current thread", async () => {
    const { req, res, chat } = mk({})
    await POST(req, res)
    expect(chat.updateThreads).not.toHaveBeenCalled()
    expect(res.json).toHaveBeenCalledWith({ thread: { id: "t1", status: "open" } })
  })
})
