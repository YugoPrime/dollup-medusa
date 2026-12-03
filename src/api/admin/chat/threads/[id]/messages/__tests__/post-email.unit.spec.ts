const sendEmailReply = jest.fn(async () => ({ message: { id: "m1", meta_status: "sent" }, thread: { id: "t1" } }))
jest.mock("../../../../../../../lib/inbound-email/send-reply", () => ({
  sendEmailReply: (...a: any[]) => (sendEmailReply as any)(...a),
}))
jest.mock("resend", () => ({ Resend: jest.fn().mockImplementation(() => ({ emails: { send: jest.fn() } })) }))

import { POST } from "../route"

const mkReq = (channel: string, body: any) => {
  const chat: any = {
    listThreads: jest.fn(async () => [{ id: "t1", channel }]),
    sendOutboundMessenger: jest.fn(async () => ({ message: { id: "x" }, thread: { id: "t1" } })),
  }
  const req: any = { params: { id: "t1" }, body, scope: { resolve: () => chat }, auth: { actor_id: "u1" } }
  const res: any = { statusCode: 200, status: jest.fn(function (this: any, c: number) { this.statusCode = c; return this }), json: jest.fn() }
  return { req, res, chat }
}

describe("POST thread messages", () => {
  beforeEach(() => {
    sendEmailReply.mockClear()
    process.env.RESEND_API_KEY = "k"
  })

  it("email thread accepts 3000 chars and passes order_id", async () => {
    const { req, res } = mkReq("email", { text: "a".repeat(3000), order_id: "o1" })
    await POST(req, res)
    expect(res.status).not.toHaveBeenCalled()
    expect(sendEmailReply).toHaveBeenCalledTimes(1)
    const input: any = (sendEmailReply.mock.calls[0] as any)[1]
    expect(input).toMatchObject({ threadId: "t1", orderId: "o1", senderUserId: "u1" })
    expect(res.json).toHaveBeenCalledWith({
      messages: [{ id: "m1", meta_status: "sent" }],
      thread: { id: "t1" },
      message: { id: "m1", meta_status: "sent" },
    })
  })

  it("email thread rejects 5001 chars", async () => {
    const { req, res } = mkReq("email", { text: "a".repeat(5001) })
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(sendEmailReply).not.toHaveBeenCalled()
  })

  it("messenger thread still rejects 2001 chars", async () => {
    const { req, res, chat } = mkReq("messenger", { text: "a".repeat(2001) })
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(chat.sendOutboundMessenger).not.toHaveBeenCalled()
  })

  it("other channels still 501", async () => {
    const { req, res } = mkReq("whatsapp", { text: "hi" })
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(501)
  })

  it("rejects more than 5 attachments", async () => {
    const a = { url_r2: "https://x/a.jpg", mime: "image/jpeg" }
    const { req, res } = mkReq("email", { attachments: [a, a, a, a, a, a] })
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
  })

  it("rejects attachments outside R2_PUBLIC_URL and when it is unset", async () => {
    const a = { url_r2: "https://evil.example/a.jpg", mime: "image/jpeg" }
    process.env.R2_PUBLIC_URL = "https://pub.r2.dev/"
    let r = mkReq("email", { text: "hi", attachments: [a] })
    await POST(r.req, r.res)
    expect(r.res.status).toHaveBeenCalledWith(400)
    expect(sendEmailReply).not.toHaveBeenCalled()

    r = mkReq("email", { text: "hi", attachments: [{ url_r2: "https://pub.r2.dev.evil.com/a.jpg", mime: "image/jpeg" }] })
    await POST(r.req, r.res)
    expect(r.res.status).toHaveBeenCalledWith(400)

    r = mkReq("email", { text: "hi", attachments: [{ url_r2: "https://pub.r2.dev/inbox/a.jpg", mime: "image/jpeg" }] })
    await POST(r.req, r.res)
    expect(r.res.status).not.toHaveBeenCalled()
    expect(sendEmailReply).toHaveBeenCalledTimes(1)

    delete process.env.R2_PUBLIC_URL
    r = mkReq("email", { text: "hi", attachments: [a] })
    await POST(r.req, r.res)
    expect(r.res.status).toHaveBeenCalledWith(400)
    expect(r.res.json).toHaveBeenCalledWith({ error: "Attachments are not configured" })
  })
})
