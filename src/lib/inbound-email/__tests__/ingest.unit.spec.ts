import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { processInboundEmail, type IngestDeps } from "../ingest"
import type { OrderLookup } from "../match-order"

const fx = (n: string) => readFileSync(join(__dirname, "fixtures", `${n}.eml`))
const sha = (v: string | Buffer) => createHash("sha256").update(v).digest("hex")

function setup(opts: {
  lookup?: Partial<OrderLookup>
  duplicate?: boolean
  upload?: IngestDeps["upload"]
  alert?: IngestDeps["alert"]
} = {}) {
  const ingest = jest.fn(async (_input: any) => ({
    message: { id: "msg_1" },
    thread: { id: "th_1" },
    contact: { id: "ct_1", display_name: null, link_status: "unknown" },
    duplicate: !!opts.duplicate,
  }))
  const upload = jest.fn(
    opts.upload ?? (async (_b: Buffer, _m: string, key: string) => ({ url: `https://r2/${key}/f` })),
  )
  const alert = jest.fn(opts.alert ?? (async () => {}))
  const link = jest.fn(async (_c: string, _e: string) => {})
  const getOrderDisplayId = jest.fn(async (_id: string) => 1333 as number | null)
  const log = jest.fn()
  const lookup: OrderLookup = {
    findOrderIdByEmailMessageIds: async () => null,
    findOrderEmailById: async () => null,
    findOrderByDisplayId: async () => null,
    findRecentOrderByEmail: async () => null,
    hasAnyOrderByEmail: async () => false,
    ...opts.lookup,
  }
  const deps: IngestDeps = {
    chat: { ingestInboundEmail: ingest } as any,
    lookup,
    upload,
    linkContactToCustomer: link,
    alert,
    getOrderDisplayId,
    log,
  }
  return { deps, ingest, upload, alert, link, getOrderDisplayId, log }
}

const orderLookup: Partial<OrderLookup> = {
  findOrderIdByEmailMessageIds: async () => "order_1",
}
const hasOrders: Partial<OrderLookup> = { hasAnyOrderByEmail: async () => true }
const env = { from: null, to: null }

describe("processInboundEmail", () => {
  it("stores a matched reply and alerts once", async () => {
    const s = setup({ lookup: orderLookup })
    const r = await processInboundEmail(s.deps, fx("gmail-reply-en"), env)
    expect(r).toEqual({ status: "stored", messageId: "msg_1", orderId: "order_1", duplicate: false })
    const input = s.ingest.mock.calls[0][0]
    expect(input.externalId).toBe("<CAF1234abcd@mail.gmail.com>")
    expect(input.orderId).toBe("order_1")
    expect(input.fromAddress).toBe("jane.doe@example.com")
    expect(input.fromName).toBe("Jane Doe")
    expect(input.body).toContain("is it possible to schedule another date")
    expect(input.body).not.toContain("Customer Service Team")
    expect(input.emailMeta.full_text).toContain("Customer Service Team")
    expect(input.emailMeta.matched_by).toBe("thread")
    expect(input.attachments).toBeNull()
    expect(s.alert).toHaveBeenCalledTimes(1)
    const a = s.alert.mock.calls[0][0]
    expect(a.orderDisplayId).toBe(1333)
    expect(a.name).toBe("Jane Doe")
    expect(a.preview.length).toBeLessThanOrEqual(100)
    expect(s.link).toHaveBeenCalledWith("ct_1", "jane.doe@example.com")
  })

  it("duplicate: flagged, no alert", async () => {
    const s = setup({ lookup: orderLookup, duplicate: true })
    const r = await processInboundEmail(s.deps, fx("gmail-reply-en"), env)
    expect(r).toMatchObject({ status: "stored", duplicate: true })
    expect(s.alert).not.toHaveBeenCalled()
  })

  it("skips auto-replies without a chat write", async () => {
    const s = setup({ lookup: orderLookup })
    expect(await processInboundEmail(s.deps, fx("auto-reply"), env)).toEqual({
      status: "skipped",
      reason: "auto_reply",
    })
    expect(s.ingest).not.toHaveBeenCalled()
  })

  it("skips a stranger as unknown_sender", async () => {
    const s = setup()
    expect(await processInboundEmail(s.deps, fx("gmail-reply-en"), env)).toEqual({
      status: "skipped",
      reason: "unknown_sender",
    })
    expect(s.ingest).not.toHaveBeenCalled()
  })

  it("stores customer_no_order with orderId null and matched_by none", async () => {
    const s = setup({ lookup: hasOrders })
    const r = await processInboundEmail(s.deps, fx("no-message-id"), env)
    expect(r).toMatchObject({ status: "stored", orderId: null })
    expect(s.ingest.mock.calls[0][0].emailMeta.matched_by).toBe("none")
    expect(s.alert.mock.calls[0][0].orderDisplayId).toBeNull()
    expect(s.getOrderDisplayId).not.toHaveBeenCalled()
  })

  it("uses sha256(raw) as externalId without a Message-ID", async () => {
    const s = setup({ lookup: hasOrders })
    const raw = fx("no-message-id")
    await processInboundEmail(s.deps, raw, env)
    expect(s.ingest.mock.calls[0][0].externalId).toBe(`email:${sha(raw)}`)
  })

  it("uploads jpg + pdf under the sender key, lists the zip as skipped", async () => {
    const s = setup({ lookup: hasOrders })
    await processInboundEmail(s.deps, fx("attachments"), env)
    expect(s.upload).toHaveBeenCalledTimes(2)
    const key = `email-${sha("sofia@example.com").slice(0, 16)}`
    expect(s.upload.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      ["image/jpeg", key],
      ["application/pdf", key],
    ])
    const input = s.ingest.mock.calls[0][0]
    expect(input.attachments.map((a: any) => [a.kind, a.filename])).toEqual([
      ["image", "photo.jpg"],
      ["document", "invoice.pdf"],
    ])
    expect(input.emailMeta.skipped_attachments).toEqual(["archive.zip"])
  })

  it("skips a PDF over 10 MB by name", async () => {
    const big = Buffer.alloc(10 * 1024 * 1024 + 1, 1)
    const raw = Buffer.from(
      [
        "From: Big <big@example.com>",
        "To: hello@dollupboutique.com",
        "Subject: Big",
        "Message-ID: <big-1@example.com>",
        "MIME-Version: 1.0",
        'Content-Type: multipart/mixed; boundary="B"',
        "",
        "--B",
        "Content-Type: text/plain",
        "",
        "see attached",
        "--B",
        "Content-Type: application/pdf",
        'Content-Disposition: attachment; filename="huge.pdf"',
        "Content-Transfer-Encoding: base64",
        "",
        big.toString("base64"),
        "--B--",
        "",
      ].join("\r\n"),
    )
    const s = setup({ lookup: hasOrders })
    await processInboundEmail(s.deps, raw, env)
    expect(s.upload).not.toHaveBeenCalled()
    expect(s.ingest.mock.calls[0][0].emailMeta.skipped_attachments).toEqual(["huge.pdf"])
  })

  it("an R2 failure still stores and lists the name", async () => {
    const s = setup({
      lookup: hasOrders,
      upload: async (_b, mime) => {
        if (mime === "application/pdf") throw new Error("r2 down")
        return { url: "https://r2/x" }
      },
    })
    await processInboundEmail(s.deps, fx("attachments"), env)
    const input = s.ingest.mock.calls[0][0]
    expect(input.attachments).toHaveLength(1)
    expect(input.emailMeta.skipped_attachments).toEqual(["invoice.pdf", "archive.zip"])
    expect(s.log).toHaveBeenCalled()
  })

  it("falls back to the envelope sender when From is missing", async () => {
    const raw = Buffer.from(
      "To: hello@dollupboutique.com\r\nSubject: Hi\r\nMessage-ID: <nf@x>\r\n\r\nhello\r\n",
    )
    const s = setup({ lookup: hasOrders })
    await processInboundEmail(s.deps, raw, { from: "Env.Sender@Example.com", to: null })
    const input = s.ingest.mock.calls[0][0]
    expect(input.fromAddress).toBe("env.sender@example.com")
    expect(input.fromName).toBeNull()
  })

  it("skips as unknown_sender when From and envelope are both empty", async () => {
    const raw = Buffer.from("To: hello@dollupboutique.com\r\nSubject: Hi\r\n\r\nhello\r\n")
    const s = setup()
    expect(await processInboundEmail(s.deps, raw, env)).toEqual({
      status: "skipped",
      reason: "unknown_sender",
    })
  })

  it("clamps a future Date to now, and uses now when Date is missing", async () => {
    const mk = (date: string | null, id: string) =>
      Buffer.from(
        `From: F <f@example.com>\r\n${date ? `Date: ${date}\r\n` : ""}Subject: x\r\nMessage-ID: <${id}@x>\r\n\r\nhi\r\n`,
      )
    const s = setup({ lookup: hasOrders })
    const before = Date.now()
    await processInboundEmail(s.deps, mk("Mon, 01 Jan 2035 10:00:00 +0000", "a"), env)
    await processInboundEmail(s.deps, mk(null, "b"), env)
    expect(s.ingest.mock.calls).toHaveLength(2)
    for (const c of s.ingest.mock.calls) {
      const t = (c[0].receivedAt as Date).getTime()
      expect(t).toBeGreaterThanOrEqual(before)
      expect(t).toBeLessThanOrEqual(Date.now())
    }
  })

  it("clamps an old Date up to 8 days ago", async () => {
    const s = setup({ lookup: hasOrders })
    const raw = Buffer.from(
      "From: F <f@example.com>\r\nDate: Mon, 01 Jan 2024 10:00:00 +0000\r\nSubject: x\r\nMessage-ID: <old@x>\r\n\r\nhi\r\n",
    )
    const before = Date.now()
    await processInboundEmail(s.deps, raw, env)
    const t = (s.ingest.mock.calls[0][0].receivedAt as Date).getTime()
    const eight = 8 * 24 * 60 * 60 * 1000
    expect(t).toBeGreaterThanOrEqual(before - eight)
    expect(t).toBeLessThanOrEqual(Date.now() - eight + 5000)
  })

  it("stores image/jpg attachments as images", async () => {
    const s = setup({ lookup: hasOrders })
    const raw = Buffer.from(
      [
        "From: F <f@example.com>",
        "Subject: pic",
        "Message-ID: <jpg@x>",
        "MIME-Version: 1.0",
        'Content-Type: multipart/mixed; boundary="B"',
        "",
        "--B",
        "Content-Type: text/plain",
        "",
        "see attached",
        "--B",
        'Content-Type: image/jpg; name="a.jpg"',
        'Content-Disposition: attachment; filename="a.jpg"',
        "Content-Transfer-Encoding: base64",
        "",
        "AAAA",
        "--B--",
        "",
      ].join("\r\n"),
    )
    await processInboundEmail(s.deps, raw, env)
    expect(s.upload).toHaveBeenCalledTimes(1)
    expect(s.ingest.mock.calls[0][0].attachments[0]).toMatchObject({ kind: "image", mime: "image/jpg" })
  })

  it("keeps a past Date as is", async () => {
    // The fixture was sent on 30 Nov 2026, and a date is kept only within 8 days (MAX_PAST_DAYS) of
    // now: pin the clock a day later, or the test fails from 8 Dec 2026 on. Only Date is faked.
    jest.useFakeTimers({
      now: new Date("2026-12-01T10:00:00Z"),
      doNotFake: [
        "hrtime",
        "nextTick",
        "performance",
        "queueMicrotask",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "requestIdleCallback",
        "cancelIdleCallback",
        "setImmediate",
        "clearImmediate",
        "setInterval",
        "clearInterval",
        "setTimeout",
        "clearTimeout",
      ],
    })
    try {
      const s = setup({ lookup: orderLookup })
      await processInboundEmail(s.deps, fx("gmail-reply-en"), env)
      expect((s.ingest.mock.calls[0][0].receivedAt as Date).toISOString()).toBe(
        "2026-11-30T06:38:12.000Z",
      )
    } finally {
      jest.useRealTimers()
    }
  })

  it("an alert throw does not fail the ingest", async () => {
    const s = setup({
      lookup: orderLookup,
      alert: async () => {
        throw new Error("tg down")
      },
    })
    const r = await processInboundEmail(s.deps, fx("gmail-reply-en"), env)
    expect(r).toMatchObject({ status: "stored", duplicate: false })
    expect(s.log).toHaveBeenCalled()
  })

  it("a link throw does not fail the ingest and the alert still goes", async () => {
    const s = setup({ lookup: orderLookup })
    s.link.mockRejectedValueOnce(new Error("boom"))
    const r = await processInboundEmail(s.deps, fx("gmail-reply-en"), env)
    expect(r.status).toBe("stored")
    expect(s.alert).toHaveBeenCalledTimes(1)
  })

  it("resolves the display id for a recent_order match", async () => {
    const s = setup({ lookup: { findRecentOrderByEmail: async () => ({ id: "order_9" }) } })
    s.getOrderDisplayId.mockResolvedValueOnce(1400)
    await processInboundEmail(s.deps, fx("no-message-id"), env)
    expect(s.getOrderDisplayId).toHaveBeenCalledWith("order_9")
    expect(s.alert.mock.calls[0][0].orderDisplayId).toBe(1400)
    expect(s.ingest.mock.calls[0][0].emailMeta.matched_by).toBe("recent_order")
  })

  it("alerts with a null display id when the order has none", async () => {
    const s = setup({ lookup: orderLookup })
    s.getOrderDisplayId.mockResolvedValueOnce(null)
    await processInboundEmail(s.deps, fx("gmail-reply-en"), env)
    expect(s.alert.mock.calls[0][0].orderDisplayId).toBeNull()
  })
})
