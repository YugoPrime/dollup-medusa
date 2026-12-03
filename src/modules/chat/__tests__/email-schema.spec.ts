import { moduleIntegrationTestRunner } from "@medusajs/test-utils"

import { CHAT_MODULE } from "../index"
import ChatModuleService from "../service"
import type { EmailMeta } from "../types"

if (!process.env.DB_PORT || process.env.DB_PORT === "5432") {
  throw new Error("Refusing to run: DB_PORT unset or 5432 (production tunnel). Use the 55442 test DB.")
}

jest.setTimeout(60 * 1000)

moduleIntegrationTestRunner<ChatModuleService>({
  moduleName: CHAT_MODULE,
  resolve: "./src/modules/chat",
  testSuite: ({ service }) => {
    describe("email channel schema", () => {
      it("creates an email contact and thread", async () => {
        const contact = (await service.createContacts({
          channel: "email",
          external_id: "buyer@example.com",
          display_name: "Buyer",
        } as any)) as any
        expect(contact.channel).toBe("email")
        const thread = (await service.createThreads({
          channel: "email",
          contact_id: contact.id,
          status: "open",
          unread_count: 0,
        } as any)) as any
        expect(thread.channel).toBe("email")
      })

      it("stores order_id, email_meta and read_at on a message", async () => {
        const contact = (await service.createContacts({
          channel: "email",
          external_id: "rt@example.com",
        } as any)) as any
        const thread = (await service.createThreads({
          channel: "email",
          contact_id: contact.id,
        } as any)) as any
        const meta: EmailMeta = {
          subject: "Re: Order #1001",
          message_id: "<abc@mail>",
          in_reply_to: "<root@mail>",
          references: ["<root@mail>", "<abc@mail>"],
          from_address: "rt@example.com",
          from_name: "RT",
          to: ["hello@dollupboutique.com"],
          full_text: "hi\n> quoted",
          different_sender: false,
          skipped_attachments: [],
          matched_by: "subject",
        }
        const readAt = new Date("2026-12-03T10:00:00.000Z")
        const msg = (await service.createMessages({
          thread_id: thread.id,
          direction: "inbound",
          body: "hi",
          order_id: "order_01ABC",
          email_meta: meta,
          read_at: readAt,
        } as any)) as any
        const [got] = (await service.listMessages({ id: msg.id })) as any[]
        expect(got.order_id).toBe("order_01ABC")
        expect(Array.isArray(got.email_meta.references)).toBe(true)
        expect(got.email_meta).toEqual(meta)
        expect(new Date(got.read_at).toISOString()).toBe(readAt.toISOString())
      })

      it("still accepts messenger rows", async () => {
        const contact = (await service.createContacts({
          channel: "messenger",
          external_id: "psid_x",
        } as any)) as any
        const thread = (await service.createThreads({
          channel: "messenger",
          contact_id: contact.id,
        } as any)) as any
        const msg = (await service.createMessages({
          thread_id: thread.id,
          direction: "inbound",
          body: "yo",
        } as any)) as any
        const [got] = (await service.listMessages({ id: msg.id })) as any[]
        expect(got.order_id).toBeNull()
        expect(got.email_meta).toBeNull()
        expect(got.read_at).toBeNull()
      })
    })
  },
})
