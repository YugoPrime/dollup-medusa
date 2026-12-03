import { moduleIntegrationTestRunner } from "@medusajs/test-utils"

import { CHAT_MODULE } from "../index"
import ChatModuleService from "../service"
import type { EmailMeta } from "../types"

if (!process.env.DB_PORT || process.env.DB_PORT === "5432") {
  throw new Error("Refusing to run: DB_PORT unset or 5432 (production tunnel). Use the 55442 test DB.")
}

jest.setTimeout(60 * 1000)

const meta = (over: Partial<EmailMeta> = {}): EmailMeta => ({
  subject: "Re: Order #1001",
  message_id: "<m1@mail>",
  in_reply_to: null,
  references: [],
  from_address: "buyer@example.com",
  from_name: "Buyer",
  to: ["hello@dollupboutique.com"],
  full_text: "hi",
  different_sender: false,
  skipped_attachments: [],
  matched_by: "subject",
  ...over,
})

moduleIntegrationTestRunner<ChatModuleService>({
  moduleName: CHAT_MODULE,
  resolve: "./src/modules/chat",
  testSuite: ({ service }) => {
    const ingest = (o: Record<string, any> = {}) =>
      service.ingestInboundEmail({
        fromAddress: "Buyer@Example.com",
        fromName: "Buyer",
        externalId: "<e1@mail>",
        body: "hello",
        orderId: "order_A",
        emailMeta: meta(),
        attachments: null,
        receivedAt: new Date("2026-12-03T10:00:00.000Z"),
        ...o,
      })

    describe("chat service email methods", () => {
      it("ingests a first email: contact external_id lower-cased, thread unread_count 1, message direction inbound, meta_status delivered", async () => {
        const r = await ingest({ fromAddress: "First@Example.COM", externalId: "<first@mail>" })
        expect(r.duplicate).toBe(false)
        expect(r.contact.channel).toBe("email")
        expect(r.contact.external_id).toBe("first@example.com")
        expect(r.contact.display_name).toBe("Buyer")
        expect(r.thread.unread_count).toBe(1)
        expect(r.thread.channel).toBe("email")
        expect(new Date(r.thread.last_inbound_at).toISOString()).toBe("2026-12-03T10:00:00.000Z")
        expect(r.message.direction).toBe("inbound")
        expect(r.message.sender_kind).toBe("customer")
        expect(r.message.meta_status).toBe("delivered")
        expect(r.message.external_id).toBe("<first@mail>")
        expect(r.message.order_id).toBe("order_A")
        expect(r.message.read_at).toBeNull()
      })

      it("is idempotent on externalId: duplicate true, unread_count unchanged", async () => {
        const a = await ingest({ fromAddress: "idem@example.com", externalId: "<idem@mail>" })
        const b = await ingest({ fromAddress: "idem@example.com", externalId: "<idem@mail>" })
        expect(a.duplicate).toBe(false)
        expect(b.duplicate).toBe(true)
        expect(b.message.id).toBe(a.message.id)
        const [t] = (await service.listThreads({ id: a.thread.id })) as any[]
        expect(t.unread_count).toBe(1)
        expect(await service.listMessages({ thread_id: a.thread.id })).toHaveLength(1)
      })

      it.each(["closed", "snoozed"])("a new email reopens a %s thread; a duplicate does not", async (status) => {
        const addr = `reopen-${status}@example.com`
        const a = await ingest({ fromAddress: addr, externalId: `<ro-${status}-1@mail>` })
        await service.updateThreads({ id: a.thread.id, status } as any)
        const dup = await ingest({ fromAddress: addr, externalId: `<ro-${status}-1@mail>` })
        expect(dup.duplicate).toBe(true)
        const [still] = (await service.listThreads({ id: a.thread.id })) as any[]
        expect(still.status).toBe(status)
        const fresh = await ingest({ fromAddress: addr, externalId: `<ro-${status}-2@mail>` })
        expect(fresh.duplicate).toBe(false)
        const [reopened] = (await service.listThreads({ id: a.thread.id })) as any[]
        expect(reopened.status).toBe("open")
      })

      it("two concurrent first emails from one new address → 1 contact, 1 thread, 2 messages", async () => {
        const addr = "race@example.com"
        const [a, b] = await Promise.all([
          ingest({ fromAddress: addr, externalId: "<race1@mail>" }),
          ingest({ fromAddress: addr, externalId: "<race2@mail>" }),
        ])
        expect(a.contact.id).toBe(b.contact.id)
        expect(a.thread.id).toBe(b.thread.id)
        expect(await service.listContacts({ channel: "email", external_id: addr })).toHaveLength(1)
        expect(await service.listThreads({ contact_id: a.contact.id })).toHaveLength(1)
        expect(await service.listMessages({ thread_id: a.thread.id })).toHaveLength(2)
        const [t] = (await service.listThreads({ id: a.thread.id })) as any[]
        expect(t.unread_count).toBe(2)
      })

      it("many parallel ingests to one existing thread keep unread_count equal to the message count", async () => {
        const addr = "par@example.com"
        const first = await ingest({ fromAddress: addr, externalId: "<par0@mail>" })
        await Promise.all(
          Array.from({ length: 8 }, (_, i) =>
            ingest({ fromAddress: addr, externalId: `<par${i + 1}@mail>` })
          )
        )
        const [t] = (await service.listThreads({ id: first.thread.id })) as any[]
        expect(await service.listMessages({ thread_id: first.thread.id })).toHaveLength(9)
        expect(t.unread_count).toBe(9)
        // ingest racing with mark-read: invariant still holds afterwards
        await Promise.all([
          service.markOrderEmailsRead("order_A"),
          ingest({ fromAddress: addr, externalId: "<par9@mail>" }),
          ingest({ fromAddress: addr, externalId: "<par10@mail>" }),
        ])
        const msgs = (await service.listMessages({ thread_id: first.thread.id })) as any[]
        const unread = msgs.filter((m) => m.direction === "inbound" && !m.read_at).length
        const [t2] = (await service.listThreads({ id: first.thread.id })) as any[]
        expect(t2.unread_count).toBe(unread)
      })

      it("thread last_* times only move forward (newer then older email)", async () => {
        const addr = "fwd@example.com"
        const newer = new Date("2026-12-03T12:00:00.000Z")
        const older = new Date("2026-12-03T08:00:00.000Z")
        await ingest({ fromAddress: addr, externalId: "<fwd1@mail>", receivedAt: newer })
        const r = await ingest({ fromAddress: addr, externalId: "<fwd2@mail>", receivedAt: older })
        expect(new Date(r.thread.last_message_at).toISOString()).toBe(newer.toISOString())
        expect(new Date(r.thread.last_inbound_at).toISOString()).toBe(newer.toISOString())
      })

      it("listOrderEmails orders by received time even when ingested out of order", async () => {
        const addr = "ooo@example.com"
        await ingest({
          fromAddress: addr, externalId: "<ooo1@mail>", orderId: "order_OOO", body: "late",
          receivedAt: new Date("2026-12-03T12:00:00.000Z"),
        })
        await ingest({
          fromAddress: addr, externalId: "<ooo2@mail>", orderId: "order_OOO", body: "early",
          receivedAt: new Date("2026-12-03T08:00:00.000Z"),
        })
        const r = await service.listOrderEmails("order_OOO")
        expect(r.messages.map((m: any) => m.body)).toEqual(["early", "late"])
        expect(r.messages[0].created_at.toString()).toBeTruthy()
        expect(new Date(r.messages[0].created_at).toISOString()).toBe("2026-12-03T08:00:00.000Z")
      })

      it("markOrderEmailsRead sets read_at only on that order's inbound messages and recounts the thread", async () => {
        const addr = "mor@example.com"
        const a = await ingest({ fromAddress: addr, externalId: "<mor1@mail>", orderId: "order_X" })
        const b = await ingest({ fromAddress: addr, externalId: "<mor2@mail>", orderId: "order_Y" })
        const res = await service.markOrderEmailsRead("order_X")
        expect(res.updated).toBe(1)
        const [ma] = (await service.listMessages({ id: a.message.id })) as any[]
        const [mb] = (await service.listMessages({ id: b.message.id })) as any[]
        expect(ma.read_at).not.toBeNull()
        expect(mb.read_at).toBeNull()
        const [t] = (await service.listThreads({ id: a.thread.id })) as any[]
        expect(t.unread_count).toBe(1)
        expect((await service.markOrderEmailsRead("order_X")).updated).toBe(0)
      })

      it("markThreadRead zeroes unread_count and sets read_at on every inbound message", async () => {
        const addr = "mtr@example.com"
        const a = await ingest({ fromAddress: addr, externalId: "<mtr1@mail>" })
        await ingest({ fromAddress: addr, externalId: "<mtr2@mail>", orderId: null })
        const t = (await service.markThreadRead(a.thread.id)) as any
        expect(t.unread_count).toBe(0)
        const msgs = (await service.listMessages({ thread_id: a.thread.id })) as any[]
        expect(msgs.every((m) => m.read_at !== null)).toBe(true)
      })

      it("setMessageOrder moves a message; countUnreadByOrder reflects it", async () => {
        const a = await ingest({
          fromAddress: "smo@example.com",
          externalId: "<smo1@mail>",
          orderId: "order_P",
          emailMeta: meta({ matched_by: "subject", subject: "keep me" }),
        })
        expect((await service.countUnreadByOrder(["order_P", "order_Q"]))["order_P"]).toEqual({ total: 1, unread: 1 })
        const moved = (await service.setMessageOrder(a.message.id, "order_Q")) as any
        expect(moved.order_id).toBe("order_Q")
        expect(moved.email_meta.matched_by).toBe("manual")
        expect(moved.email_meta.subject).toBe("keep me")
        const c = await service.countUnreadByOrder(["order_P", "order_Q"])
        expect(c["order_P"]).toEqual({ total: 0, unread: 0 })
        expect(c["order_Q"]).toEqual({ total: 1, unread: 1 })
        const cleared = (await service.setMessageOrder(a.message.id, null)) as any
        expect(cleared.order_id).toBeNull()
      })

      it("countUnreadByOrder returns {total, unread} per id and {0,0} for ids with none", async () => {
        const addr = "cub@example.com"
        const a = await ingest({ fromAddress: addr, externalId: "<cub1@mail>", orderId: "order_C" })
        await ingest({ fromAddress: addr, externalId: "<cub2@mail>", orderId: "order_C" })
        await service.markOrderEmailsRead("order_C")
        await ingest({ fromAddress: addr, externalId: "<cub3@mail>", orderId: "order_C" })
        expect(a.message.id).toBeTruthy()
        const c = await service.countUnreadByOrder(["order_C", "order_none"])
        expect(c["order_C"]).toEqual({ total: 3, unread: 1 })
        expect(c["order_none"]).toEqual({ total: 0, unread: 0 })
        expect(await service.countUnreadByOrder([])).toEqual({})
      })

      it("listOrderEmails returns ascending messages with thread and contact; nulls when none", async () => {
        const addr = "loe@example.com"
        await ingest({ fromAddress: addr, externalId: "<loe1@mail>", orderId: "order_L", body: "one" })
        await ingest({ fromAddress: addr, externalId: "<loe2@mail>", orderId: "order_L", body: "two" })
        const r = await service.listOrderEmails("order_L")
        expect(r.messages.map((m: any) => m.body)).toEqual(["one", "two"])
        expect(r.contact.external_id).toBe(addr)
        expect(r.thread.id).toBeTruthy()
        expect(await service.listOrderEmails("order_empty")).toEqual({ thread: null, contact: null, messages: [] })
      })

      it("recordOutboundEmail stores direction outbound, sender_kind staff, meta_status sent|failed with meta_error, and bumps last_message_at only when sent", async () => {
        const a = await ingest({ fromAddress: "out@example.com", externalId: "<out1@mail>", orderId: "order_O", receivedAt: new Date("2020-01-01T00:00:00.000Z") })
        const base = {
          threadId: a.thread.id,
          orderId: "order_O",
          body: "reply",
          attachments: null,
          emailMeta: meta({ subject: "Re: x" }),
          senderUserId: "user_1",
        }
        const [before] = (await service.listThreads({ id: a.thread.id })) as any[]
        const failed = await service.recordOutboundEmail({ ...base, externalId: null, status: "failed", error: "boom" })
        expect(failed.message.direction).toBe("outbound")
        expect(failed.message.sender_kind).toBe("staff")
        expect(failed.message.meta_status).toBe("failed")
        expect(failed.message.meta_error).toBe("boom")
        expect(failed.message.order_id).toBe("order_O")
        expect(new Date(failed.thread.last_message_at).getTime()).toBe(new Date(before.last_message_at).getTime())
        const sent = await service.recordOutboundEmail({ ...base, externalId: "<sent@mail>", status: "sent", error: null })
        expect(sent.message.meta_status).toBe("sent")
        expect(sent.message.external_id).toBe("<sent@mail>")
        expect(sent.message.meta_error).toBeNull()
        expect(new Date(sent.thread.last_message_at).getTime()).toBeGreaterThan(new Date(before.last_message_at).getTime())
        const [t] = (await service.listThreads({ id: a.thread.id })) as any[]
        expect(t.unread_count).toBe(1)
      })
    })
  },
})
