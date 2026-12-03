import { buildReplyEmail, sendEmailReply } from "../send-reply"

const base = {
  from: "Doll Up Team <orders@dollupboutique.com>",
  replyTo: "orders@dollupboutique.com",
  to: "cust@example.com",
  gmailCopy: "shop@gmail.com" as string | null,
  lastInbound: null as any,
  text: "Hello",
  attachments: [] as Array<{ url: string; filename: string }>,
}
const inbound = (subject: string | null, messageId: string | null = "<m2@x>", references: string[] = ["<m1@x>"]) => ({
  subject,
  messageId,
  references,
})

describe("buildReplyEmail", () => {
  it("normalises the subject", () => {
    const s = (subject: string | null) =>
      buildReplyEmail({ ...base, lastInbound: inbound(subject) }).subject
    expect(s("Re: Order #1333 scheduled")).toBe("Re: Order #1333 scheduled")
    expect(s("Order #1333 scheduled")).toBe("Re: Order #1333 scheduled")
    expect(s("RE: x")).toBe("RE: x")
    expect(s("RE : Commande #1333")).toBe("RE : Commande #1333")
    expect(s("Fwd: x")).toBe("Re: Fwd: x")
    expect(s(null)).toBe("Re: Doll Up Boutique")
    expect(buildReplyEmail(base).subject).toBe("Re: Doll Up Boutique")
  })

  it("sets threading headers", () => {
    const out = buildReplyEmail({ ...base, lastInbound: inbound("x") })
    expect(out.headers).toEqual({ "In-Reply-To": "<m2@x>", References: "<m1@x> <m2@x>" })
  })

  it("has no headers key without a messageId, subject still Re:", () => {
    const out = buildReplyEmail({ ...base, lastInbound: inbound("Hi", null) })
    expect("headers" in out).toBe(false)
    expect(out.subject).toBe("Re: Hi")
  })

  it("adds the Gmail copy in bcc unless missing or a loop", () => {
    expect(buildReplyEmail(base).bcc).toEqual(["shop@gmail.com"])
    expect("bcc" in buildReplyEmail({ ...base, gmailCopy: null })).toBe(false)
    expect("bcc" in buildReplyEmail({ ...base, gmailCopy: "ORDERS@dollupboutique.com" })).toBe(false)
    expect("bcc" in buildReplyEmail({ ...base, replyTo: "other@x.com", gmailCopy: "Orders@DollUpBoutique.com" })).toBe(false)
  })

  it("escapes html, converts newlines, signs off", () => {
    const out = buildReplyEmail({ ...base, text: "<b>hi</b>\nline2" })
    expect(out.html).toContain("&lt;b&gt;hi&lt;/b&gt;<br>line2")
    expect(out.html).not.toContain("<b>hi</b>")
    expect(out.text.endsWith("Doll Up Boutique")).toBe(true)
    expect(out.html.replace(/<\/?[a-z]+[^>]*>/g, "").trim().endsWith("Doll Up Boutique")).toBe(true)
  })

  it("maps attachments", () => {
    const out = buildReplyEmail({ ...base, attachments: [{ url: "https://r2/a.jpg", filename: "a.jpg" }] })
    expect(out.attachments).toEqual([{ path: "https://r2/a.jpg", filename: "a.jpg" }])
    expect(out.to).toEqual(["cust@example.com"])
  })
})

describe("buildReplyEmail sanitising", () => {
  const CRLF = /[\r\n]/
  it("strips CR/LF from the subject", () => {
    const out = buildReplyEmail({ ...base, lastInbound: inbound("x\r\nBcc: a@b.c") })
    expect(CRLF.test(out.subject)).toBe(false)
    expect(out.subject).toBe("Re: x Bcc: a@b.c")
  })
  it("drops headers for a bad message id", () => {
    for (const bad of ["<a@b>\r\nBcc: x", "no-brackets", "<a b@c>"]) {
      const out = buildReplyEmail({ ...base, lastInbound: inbound("Hi", bad) })
      expect("headers" in out).toBe(false)
      expect(out.subject).toBe("Re: Hi")
    }
  })
  it("drops only bad references", () => {
    const out = buildReplyEmail({ ...base, lastInbound: inbound("x", "<m@x>", ["<a@x>", "<b@x>\r\nBcc: y", "junk", "<c@x>"]) })
    expect(out.headers!.References).toBe("<a@x> <c@x> <m@x>")
  })
  it("caps References to first + last 15 + current", () => {
    const refs = Array.from({ length: 30 }, (_, i) => `<r${i}@x>`)
    const out = buildReplyEmail({ ...base, lastInbound: inbound("x", "<m@x>", refs) })
    const parts = out.headers!.References.split(" ")
    expect(parts).toHaveLength(17)
    expect(parts[0]).toBe("<r0@x>")
    expect(parts[1]).toBe("<r15@x>")
    expect(parts[15]).toBe("<r29@x>")
    expect(parts[16]).toBe("<m@x>")
  })
})

describe("sendEmailReply", () => {
  const ENV = { ...process.env }
  beforeEach(() => {
    process.env.RESEND_API_KEY = "k"
    process.env.RESEND_FROM_EMAIL = "orders@dollupboutique.com"
    delete process.env.RESEND_FROM_NAME
    delete process.env.RESEND_REPLY_TO
    process.env.INBOUND_EMAIL_GMAIL_COPY = "shop@gmail.com"
  })
  afterAll(() => {
    process.env = ENV
  })

  const mkChat = (inboundMsgs: any[]) => {
    const recordOutboundEmail = jest.fn(async (i: any) => ({
      message: { id: "out1", meta_status: i.status, meta_error: i.error },
      thread: { id: "t1" },
    }))
    const chat: any = {
      listThreads: jest.fn(async () => [{ id: "t1", contact_id: "c1", channel: "email" }]),
      listContacts: jest.fn(async () => [{ id: "c1", external_id: "cust@example.com" }]),
      listMessages: jest.fn(async () => inboundMsgs),
      recordOutboundEmail,
    }
    return chat
  }
  const msgs = [
    { id: "a", order_id: "o1", created_at: "2026-12-01T10:00:00Z", email_meta: { subject: "Order 1", message_id: "<a@x>", references: [] } },
    { id: "b", order_id: "o2", created_at: "2026-12-02T10:00:00Z", email_meta: { subject: "Order 2", message_id: "<b@x>", references: ["<z@x>"] } },
    { id: "c", order_id: "o1", created_at: "2026-12-03T10:00:00Z", email_meta: { subject: "Order 1 again", message_id: "<c@x>", references: ["<a@x>"] } },
  ]
  const input = { threadId: "t1", orderId: null as string | null, text: "Hi there", attachments: [], senderUserId: "u1" }

  it("records a sent row", async () => {
    const chat = mkChat(msgs)
    const send = jest.fn(async (_p: any) => ({ data: { id: "re_1" }, error: null }))
    await sendEmailReply({ chat, resend: { emails: { send } } }, { ...input, orderId: "o2" })
    const payload: any = send.mock.calls[0][0]
    expect(payload.from).toBe("Doll Up Team <orders@dollupboutique.com>")
    expect(payload.to).toEqual(["cust@example.com"])
    expect(payload.subject).toBe("Re: Order 2")
    expect(payload.headers["In-Reply-To"]).toBe("<b@x>")
    const rec = chat.recordOutboundEmail.mock.calls[0][0]
    expect(rec).toMatchObject({ status: "sent", externalId: "resend:re_1", orderId: "o2", body: "Hi there", senderUserId: "u1" })
    expect(rec.emailMeta).toMatchObject({
      subject: "Re: Order 2", message_id: null, in_reply_to: "<b@x>", references: ["<z@x>", "<b@x>"],
      from_address: "orders@dollupboutique.com", from_name: "Doll Up Team", to: ["cust@example.com"],
      full_text: "Hi there", different_sender: false, skipped_attachments: [], matched_by: null,
    })
  })

  it("derives the order from the newest inbound and threads on it", async () => {
    const chat = mkChat(msgs)
    const send = jest.fn(async (_p: any) => ({ data: { id: "re_1" }, error: null }))
    await sendEmailReply({ chat, resend: { emails: { send } } }, input)
    const rec = chat.recordOutboundEmail.mock.calls[0][0]
    expect(rec.orderId).toBe("o1")
    expect((send.mock.calls[0][0] as any).headers["In-Reply-To"]).toBe("<c@x>")
  })

  it("falls back to the newest inbound when the order has no inbound", async () => {
    const chat = mkChat(msgs)
    const send = jest.fn(async (_p: any) => ({ data: { id: "re_1" }, error: null }))
    await sendEmailReply({ chat, resend: { emails: { send } } }, { ...input, orderId: "o9" })
    expect((send.mock.calls[0][0] as any).headers["In-Reply-To"]).toBe("<c@x>")
    expect(chat.recordOutboundEmail.mock.calls[0][0].orderId).toBe("o9")
  })

  it("breaks created_at ties by id desc", async () => {
    const tie = [
      { id: "a", order_id: null, created_at: "2026-12-01T10:00:00Z", email_meta: { subject: "A", message_id: "<a@x>", references: [] } },
      { id: "b", order_id: null, created_at: "2026-12-01T10:00:00Z", email_meta: { subject: "B", message_id: "<b@x>", references: [] } },
    ]
    const chat = mkChat(tie)
    const send = jest.fn(async (_p: any) => ({ data: { id: "r" }, error: null }))
    await sendEmailReply({ chat, resend: { emails: { send } } }, input)
    expect((send.mock.calls[0][0] as any).headers["In-Reply-To"]).toBe("<b@x>")
  })

  it("records a failed row on a Resend error", async () => {
    const chat = mkChat(msgs)
    const send = jest.fn(async () => ({ data: null, error: { message: "bad domain" } }))
    const out = await sendEmailReply({ chat, resend: { emails: { send } } }, input)
    const rec = chat.recordOutboundEmail.mock.calls[0][0]
    expect(rec).toMatchObject({ status: "failed", error: "bad domain", externalId: null })
    expect(out.message.meta_status).toBe("failed")
  })

  it("records a failed row when send throws", async () => {
    const chat = mkChat(msgs)
    const send = jest.fn(async () => { throw new Error("network down") })
    await sendEmailReply({ chat, resend: { emails: { send } } }, input)
    expect(chat.recordOutboundEmail.mock.calls[0][0]).toMatchObject({ status: "failed", error: "network down", externalId: null })
  })

  it("records a failed row when not configured", async () => {
    delete process.env.RESEND_FROM_EMAIL
    const chat = mkChat(msgs)
    const send = jest.fn()
    await sendEmailReply({ chat, resend: { emails: { send } } }, input)
    expect(send).not.toHaveBeenCalled()
    expect(chat.recordOutboundEmail.mock.calls[0][0]).toMatchObject({ status: "failed", error: "Email sending is not configured" })
    process.env.RESEND_FROM_EMAIL = "orders@dollupboutique.com"
    const chat2 = mkChat(msgs)
    await sendEmailReply({ chat: chat2, resend: null }, input)
    expect(chat2.recordOutboundEmail.mock.calls[0][0]).toMatchObject({ status: "failed", error: "Email sending is not configured" })
  })

  it("stores attachments as one row with basenames", async () => {
    const chat = mkChat(msgs)
    const send = jest.fn(async (_p: any) => ({ data: { id: "r" }, error: null }))
    await sendEmailReply(
      { chat, resend: { emails: { send } } },
      { ...input, attachments: [{ url_r2: "https://r2.x/p/a%20b.jpg?v=1", mime: "image/jpeg" }, { url_r2: "https://r2.x/c.png", mime: "image/png", size: 5 }] }
    )
    const rec = chat.recordOutboundEmail.mock.calls[0][0]
    expect(rec.attachments).toEqual([
      { kind: "image", url_r2: "https://r2.x/p/a%20b.jpg?v=1", mime: "image/jpeg", size: 0, filename: "a b.jpg" },
      { kind: "image", url_r2: "https://r2.x/c.png", mime: "image/png", size: 5, filename: "c.png" },
    ])
    expect((send.mock.calls[0][0] as any).attachments).toHaveLength(2)
  })

  it("fails without calling Resend when the customer address is empty", async () => {
    const chat = mkChat(msgs)
    chat.listContacts = jest.fn(async () => [{ id: "c1", external_id: "" }])
    const send = jest.fn()
    await sendEmailReply({ chat, resend: { emails: { send } } }, input)
    expect(send).not.toHaveBeenCalled()
    expect(chat.recordOutboundEmail.mock.calls[0][0]).toMatchObject({ status: "failed", error: "No customer address" })
  })

  it("lists inbound newest first with a take cap", async () => {
    const chat = mkChat(msgs)
    const send = jest.fn(async (_p: any) => ({ data: { id: "r" }, error: null }))
    await sendEmailReply({ chat, resend: { emails: { send } } }, input)
    expect(chat.listMessages).toHaveBeenCalledWith(
      { thread_id: "t1", direction: "inbound" },
      { order: { created_at: "DESC" }, take: 50 }
    )
  })
})
