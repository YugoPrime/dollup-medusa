import { InjectManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import type { EntityManager } from "@medusajs/framework/mikro-orm/knex"
import { ChannelAccount } from "./models/channel-account"
import { Contact } from "./models/contact"
import { Thread } from "./models/thread"
import { Message } from "./models/message"
import type { EmailMeta, StoredAttachment } from "./types"

function activeManager(sharedContext?: Context<EntityManager>): EntityManager {
  return (sharedContext!.transactionManager ?? sharedContext!.manager!) as EntityManager
}

const MESSENGER_24H_MS = 24 * 60 * 60 * 1000

class ChatModuleService extends MedusaService({
  ChannelAccount,
  Contact,
  Thread,
  Message,
}) {
  async findOrCreateContact(input: {
    channel: "whatsapp" | "messenger" | "instagram" | "email"
    external_id: string
    display_name?: string | null
    profile_pic_url?: string | null
    metadata?: Record<string, unknown> | null
  }) {
    const [existing] = await this.listContacts({
      channel: input.channel,
      external_id: input.external_id,
    })
    if (existing) {
      if (input.display_name && existing.display_name !== input.display_name) {
        const updated = await this.updateContacts({
          id: existing.id,
          display_name: input.display_name,
          profile_pic_url: input.profile_pic_url ?? existing.profile_pic_url,
          metadata: input.metadata ?? existing.metadata,
          last_seen_at: new Date(),
        } as unknown as Parameters<this["updateContacts"]>[0])
        return updated
      }
      return existing
    }
    return await this.createContacts({
      channel: input.channel,
      external_id: input.external_id,
      display_name: input.display_name ?? null,
      profile_pic_url: input.profile_pic_url ?? null,
      link_status: "unknown",
      last_seen_at: new Date(),
      metadata: input.metadata ?? null,
    } as unknown as Parameters<this["createContacts"]>[0])
  }

  async ingestInboundMessenger(input: {
    pageId: string
    senderId: string
    messageId: string
    text: string | null
    attachments?: Array<{ type: string; url: string; mime?: string }>
    timestamp: number
    senderProfile?: { name?: string; profile_pic?: string }
  }): Promise<{ message: any; thread: any; contact: any }> {
    // 1. Idempotency check — must be first branch
    const [dup] = await this.listMessages({ external_id: input.messageId })
    if (dup) {
      const [dupThread] = await this.listThreads({ id: dup.thread_id })
      const [dupContact] = await this.listContacts({ id: dupThread.contact_id })
      return { message: dup, thread: dupThread, contact: dupContact }
    }

    // 2. Find or create contact
    const contact = (await this.findOrCreateContact({
      channel: "messenger",
      external_id: input.senderId,
      display_name: input.senderProfile?.name ?? null,
      profile_pic_url: input.senderProfile?.profile_pic ?? null,
    })) as any

    // 3. Find or create thread
    let [thread] = await this.listThreads({
      channel: "messenger",
      contact_id: contact.id,
    })
    if (!thread) {
      thread = (await this.createThreads({
        channel: "messenger",
        contact_id: contact.id,
        status: "open",
        unread_count: 0,
      } as unknown as Parameters<this["createThreads"]>[0])) as any
    }

    // 4. Rehost inbound image attachments to R2 (Meta URLs expire), then insert
    const rehosted: Array<{
      kind: "image"
      url_r2: string
      mime: string
      size: number
    }> = []
    if (input.attachments?.length) {
      const { rehostMetaAttachment } = await import(
        "./lib/rehost-meta-attachment.js"
      )
      for (const a of input.attachments) {
        const out = await rehostMetaAttachment(a, (thread as any).id)
        if (out) rehosted.push(out)
      }
    }
    const message = await this.createMessages({
      thread_id: (thread as any).id,
      direction: "inbound",
      external_id: input.messageId,
      sender_kind: "customer",
      body: input.text,
      attachments: rehosted.length > 0 ? rehosted : null,
      meta_status: "delivered",
    } as unknown as Parameters<this["createMessages"]>[0])

    // 5. Bump thread counters
    const tsDate = new Date(input.timestamp)
    thread = (await this.updateThreads({
      id: (thread as any).id,
      last_message_at: tsDate,
      last_inbound_at: tsDate,
      unread_count: ((thread as any).unread_count ?? 0) + 1,
    } as unknown as Parameters<this["updateThreads"]>[0])) as any

    return { message, thread, contact }
  }

  /**
   * Send an outbound text message on a Messenger thread.
   *
   * Calls Meta's Send API and writes one chat_message row regardless of
   * outcome. On success the row carries the Meta `mid` so future webhook
   * echoes (which we already filter out) line up. On failure the row's
   * meta_status is `failed` and meta_error holds the upstream message —
   * this lets the inbox UI render failed sends without a separate table.
   *
   * The 24h customer-engagement window is enforced here (not at the route)
   * so any caller — composer, scheduled sender, future AI agent — gets the
   * same gate. Pass `tag: "HUMAN_AGENT"` to send past 24h; Meta still
   * requires the page to be allowlisted for that tag in production.
   */
  async sendOutboundMessenger(input: {
    threadId: string
    text: string
    senderUserId?: string | null
    tag?: "HUMAN_AGENT" | null
  }): Promise<{ message: any; thread: any }> {
    const text = input.text?.trim()
    if (!text) {
      throw new Error("Cannot send empty message")
    }

    const [thread] = await this.listThreads({ id: input.threadId })
    if (!thread) {
      throw new Error(`Thread not found: ${input.threadId}`)
    }
    if (thread.channel !== "messenger") {
      throw new Error(
        `sendOutboundMessenger called on ${thread.channel} thread`
      )
    }
    const [contact] = await this.listContacts({ id: thread.contact_id })
    if (!contact) {
      throw new Error(`Contact not found for thread ${input.threadId}`)
    }

    // 24h gate — Meta rejects MESSAGE_TAG-less sends past the window
    const lastInbound = thread.last_inbound_at
      ? new Date(thread.last_inbound_at).getTime()
      : 0
    const outsideWindow = !lastInbound || Date.now() - lastInbound > MESSENGER_24H_MS
    if (outsideWindow && !input.tag) {
      throw new Error(
        "Outside 24h window — pass tag: 'HUMAN_AGENT' to send (page must be allowlisted)"
      )
    }

    const accessToken = process.env.META_PAGE_ACCESS_TOKEN
    const graphVersion = process.env.META_GRAPH_VERSION || "v20.0"
    if (!accessToken) {
      // Persist a failed row so the staff sees what happened in the UI
      const failed = await this.createMessages({
        thread_id: thread.id,
        direction: "outbound",
        external_id: null,
        sender_kind: "staff",
        sender_user_id: input.senderUserId ?? null,
        body: text,
        attachments: null,
        meta_status: "failed",
        meta_error: "META_PAGE_ACCESS_TOKEN not configured",
      } as unknown as Parameters<this["createMessages"]>[0])
      return { message: failed, thread }
    }

    const url = `https://graph.facebook.com/${graphVersion}/me/messages?access_token=${encodeURIComponent(
      accessToken
    )}`
    const body: Record<string, unknown> = {
      recipient: { id: contact.external_id },
      message: { text },
      messaging_type: input.tag ? "MESSAGE_TAG" : "RESPONSE",
    }
    if (input.tag) body.tag = input.tag

    let metaMid: string | null = null
    let metaError: string | null = null
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const json = (await resp.json().catch(() => ({}))) as {
        message_id?: string
        error?: { message?: string; code?: number; type?: string }
      }
      if (!resp.ok || json.error) {
        metaError =
          json.error?.message ||
          `Meta send failed (${resp.status} ${resp.statusText})`
      } else {
        metaMid = json.message_id ?? null
      }
    } catch (err) {
      metaError = (err as Error).message || "network error"
    }

    const now = new Date()
    const message = await this.createMessages({
      thread_id: thread.id,
      direction: "outbound",
      external_id: metaMid,
      sender_kind: "staff",
      sender_user_id: input.senderUserId ?? null,
      body: text,
      attachments: null,
      meta_status: metaError ? "failed" : "sent",
      meta_error: metaError,
    } as unknown as Parameters<this["createMessages"]>[0])

    // Bump last_message_at on success so the thread floats to the top of
    // the list. On failure leave it alone — a failed send shouldn't reorder.
    let updatedThread = thread
    if (!metaError) {
      updatedThread = (await this.updateThreads({
        id: thread.id,
        last_message_at: now,
      } as unknown as Parameters<this["updateThreads"]>[0])) as any
    }

    return { message, thread: updatedThread }
  }

  /**
   * Send one image on a Messenger thread. Returns a chat_message row with
   * direction=outbound and the R2 URL in attachments[0].url_r2. Mirrors
   * sendOutboundMessenger's 24h gate + failure-row persistence. Caller is
   * responsible for uploading the file to R2 (via /admin/chat/uploads) and
   * passing the public R2 URL here. Loop this from the route to send up to
   * 5 images — Meta has no true multi-attach in Messenger.
   */
  async sendOutboundMessengerImage(input: {
    threadId: string
    attachment: { url_r2: string; mime: string; size?: number }
    senderUserId?: string | null
    tag?: "HUMAN_AGENT" | null
  }): Promise<{ message: any; thread: any }> {
    const { url_r2, mime } = input.attachment
    if (!url_r2 || !mime.startsWith("image/")) {
      throw new Error("Invalid attachment: must have url_r2 and image mime")
    }

    const [thread] = await this.listThreads({ id: input.threadId })
    if (!thread) throw new Error(`Thread not found: ${input.threadId}`)
    if (thread.channel !== "messenger") {
      throw new Error(`sendOutboundMessengerImage called on ${thread.channel} thread`)
    }
    const [contact] = await this.listContacts({ id: thread.contact_id })
    if (!contact) throw new Error(`Contact not found for thread ${input.threadId}`)

    const lastInbound = thread.last_inbound_at
      ? new Date(thread.last_inbound_at).getTime()
      : 0
    const outsideWindow = !lastInbound || Date.now() - lastInbound > MESSENGER_24H_MS
    if (outsideWindow && !input.tag) {
      throw new Error(
        "Outside 24h window — pass tag: 'HUMAN_AGENT' to send (page must be allowlisted)",
      )
    }

    const accessToken = process.env.META_PAGE_ACCESS_TOKEN
    const graphVersion = process.env.META_GRAPH_VERSION || "v20.0"
    const persistedAttachment = {
      kind: "image" as const,
      url_r2,
      mime,
      size: input.attachment.size,
    }

    if (!accessToken) {
      const failed = await this.createMessages({
        thread_id: thread.id,
        direction: "outbound",
        external_id: null,
        sender_kind: "staff",
        sender_user_id: input.senderUserId ?? null,
        body: null,
        attachments: [persistedAttachment],
        meta_status: "failed",
        meta_error: "META_PAGE_ACCESS_TOKEN not configured",
      } as unknown as Parameters<this["createMessages"]>[0])
      return { message: failed, thread }
    }

    const url = `https://graph.facebook.com/${graphVersion}/me/messages?access_token=${encodeURIComponent(
      accessToken,
    )}`
    const body: Record<string, unknown> = {
      recipient: { id: contact.external_id },
      message: {
        attachment: {
          type: "image",
          payload: { url: url_r2, is_reusable: false },
        },
      },
      messaging_type: input.tag ? "MESSAGE_TAG" : "RESPONSE",
    }
    if (input.tag) body.tag = input.tag

    let metaMid: string | null = null
    let metaError: string | null = null
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const json = (await resp.json().catch(() => ({}))) as {
        message_id?: string
        error?: { message?: string; code?: number }
      }
      if (!resp.ok || json.error) {
        metaError =
          json.error?.message ||
          `Meta send failed (${resp.status} ${resp.statusText})`
      } else {
        metaMid = json.message_id ?? null
      }
    } catch (err) {
      metaError = (err as Error).message || "network error"
    }

    const message = await this.createMessages({
      thread_id: thread.id,
      direction: "outbound",
      external_id: metaMid,
      sender_kind: "staff",
      sender_user_id: input.senderUserId ?? null,
      body: null,
      attachments: [persistedAttachment],
      meta_status: metaError ? "failed" : "sent",
      meta_error: metaError,
    } as unknown as Parameters<this["createMessages"]>[0])

    let updatedThread = thread
    if (!metaError) {
      updatedThread = (await this.updateThreads({
        id: thread.id,
        last_message_at: new Date(),
      } as unknown as Parameters<this["updateThreads"]>[0])) as any
    }

    return { message, thread: updatedThread }
  }

  // ---------------------------------------------------------------------
  // Email channel
  // ---------------------------------------------------------------------

  /**
   * Find-or-create that survives a concurrent first insert: the unique
   * indexes (contact channel+external_id, thread channel+contact_id) make the
   * loser's create throw, so on any create error we re-read and only rethrow
   * if the row still isn't there. This relies on each service call running in
   * its own transaction: a failed insert must not poison the re-read.
   */
  private async findOrCreateEmailThread(contactId: string): Promise<any> {
    const find = async () => {
      const [t] = await this.listThreads({ channel: "email", contact_id: contactId })
      return t as any
    }
    const existing = await find()
    if (existing) return existing
    try {
      return (await this.createThreads({
        channel: "email",
        contact_id: contactId,
        status: "open",
        unread_count: 0,
      } as unknown as Parameters<this["createThreads"]>[0])) as any
    } catch (err) {
      const again = await find()
      if (again) return again
      throw err
    }
  }

  private async findOrCreateEmailContact(address: string, name: string | null): Promise<any> {
    const find = async () => {
      const [c] = await this.listContacts({ channel: "email", external_id: address })
      return c as any
    }
    let contact = await find()
    if (!contact) {
      try {
        contact = (await this.createContacts({
          channel: "email",
          external_id: address,
          display_name: name,
          profile_pic_url: null,
          link_status: "unknown",
          last_seen_at: new Date(),
          metadata: null,
        } as unknown as Parameters<this["createContacts"]>[0])) as any
      } catch (err) {
        contact = await find()
        if (!contact) throw err
      }
    }
    if (name && contact.display_name !== name) {
      contact = (await this.updateContacts({
        id: contact.id,
        display_name: name,
        last_seen_at: new Date(),
      } as unknown as Parameters<this["updateContacts"]>[0])) as any
    }
    return contact
  }

  async ingestInboundEmail(input: {
    fromAddress: string
    fromName: string | null
    externalId: string
    body: string
    orderId: string | null
    emailMeta: EmailMeta
    attachments: StoredAttachment[] | null
    receivedAt: Date
  }): Promise<{ message: any; thread: any; contact: any; duplicate: boolean }> {
    const existingDup = async () => {
      const [dup] = await this.listMessages({ external_id: input.externalId })
      if (!dup) return null
      const [thread] = await this.listThreads({ id: dup.thread_id })
      const [contact] = await this.listContacts({ id: thread.contact_id })
      return { message: dup, thread, contact, duplicate: true }
    }
    const dup0 = await existingDup()
    if (dup0) return dup0

    const contact = await this.findOrCreateEmailContact(
      input.fromAddress.trim().toLowerCase(),
      input.fromName
    )
    const thread = await this.findOrCreateEmailThread(contact.id)

    let message: any
    try {
      message = await this.createMessages({
        thread_id: thread.id,
        direction: "inbound",
        external_id: input.externalId,
        sender_kind: "customer",
        body: input.body,
        attachments: input.attachments && input.attachments.length ? input.attachments : null,
        meta_status: "delivered",
        order_id: input.orderId,
        email_meta: input.emailMeta,
        read_at: null,
        // Conversation order = received order, not processing order.
        created_at: input.receivedAt,
      } as unknown as Parameters<this["createMessages"]>[0])
    } catch (err) {
      // Same externalId inserted concurrently: the unique index rejected us.
      const dup = await existingDup()
      if (dup) return dup
      throw err
    }

    await this.bumpThreadInbound(thread.id, input.receivedAt)
    const updated = await this.recountThreadUnread(thread.id)
    return { message, thread: updated, contact, duplicate: false }
  }

  async recordOutboundEmail(input: {
    threadId: string
    orderId: string | null
    body: string
    attachments: StoredAttachment[] | null
    emailMeta: EmailMeta
    externalId: string | null
    status: "sent" | "failed"
    error: string | null
    senderUserId: string | null
  }): Promise<{ message: any; thread: any }> {
    const [thread] = await this.listThreads({ id: input.threadId })
    if (!thread) throw new Error(`Thread not found: ${input.threadId}`)
    const message = await this.createMessages({
      thread_id: thread.id,
      direction: "outbound",
      external_id: input.externalId,
      sender_kind: "staff",
      sender_user_id: input.senderUserId,
      body: input.body,
      attachments: input.attachments && input.attachments.length ? input.attachments : null,
      meta_status: input.status,
      meta_error: input.status === "failed" ? input.error : null,
      order_id: input.orderId,
      email_meta: input.emailMeta,
    } as unknown as Parameters<this["createMessages"]>[0])
    let updatedThread: any = thread
    if (input.status === "sent") {
      updatedThread = await this.updateThreads({
        id: thread.id,
        last_message_at: new Date(),
      } as unknown as Parameters<this["updateThreads"]>[0])
    }
    return { message, thread: updatedThread }
  }

  async listOrderEmails(
    orderId: string
  ): Promise<{ thread: any | null; contact: any | null; messages: any[] }> {
    const messages = (await this.listMessages(
      { order_id: orderId },
      { order: { created_at: "ASC", id: "ASC" } }
    )) as any[]
    if (!messages.length) return { thread: null, contact: null, messages: [] }
    const newest = messages[messages.length - 1]
    const [thread] = await this.listThreads({ id: newest.thread_id })
    const [contact] = thread ? await this.listContacts({ id: thread.contact_id }) : [null]
    return { thread: thread ?? null, contact: contact ?? null, messages }
  }

  /**
   * Forward-only: last_message_at / last_inbound_at never move backwards, so a
   * late-processed older email can't rewind the thread. One atomic statement.
   */
  @InjectManager()
  async bumpThreadInbound(
    threadId: string,
    at: Date,
    @MedusaContext() sharedContext?: Context<EntityManager>
  ): Promise<void> {
    await activeManager(sharedContext).execute(
      'update "chat_thread" set ' +
        '"last_message_at" = greatest(coalesce("last_message_at", ?::timestamptz), ?::timestamptz), ' +
        '"last_inbound_at" = greatest(coalesce("last_inbound_at", ?::timestamptz), ?::timestamptz), ' +
        "\"status\" = 'open', " +
        '"updated_at" = now() where "id" = ? and "deleted_at" is null',
      [at, at, at, at, threadId]
    )
  }

  /**
   * Atomic recount: unread_count is set from a subselect in ONE statement, so
   * concurrent ingests / mark-read calls can't leave a stale value.
   */
  @InjectManager()
  async recountThreadUnreadAtomic(
    threadId: string,
    @MedusaContext() sharedContext?: Context<EntityManager>
  ): Promise<void> {
    await activeManager(sharedContext).execute(
      'update "chat_thread" set "unread_count" = (select count(*) from "chat_message" ' +
        "where \"thread_id\" = ? and \"direction\" = 'inbound' and \"read_at\" is null and \"deleted_at\" is null), " +
        '"updated_at" = now() where "id" = ? and "deleted_at" is null',
      [threadId, threadId]
    )
  }

  async recountThreadUnread(threadId: string): Promise<any> {
    await this.recountThreadUnreadAtomic(threadId)
    const [thread] = await this.listThreads({ id: threadId })
    return thread
  }

  async markOrderEmailsRead(orderId: string): Promise<{ updated: number }> {
    const unread = (await this.listMessages({
      order_id: orderId,
      direction: "inbound",
      read_at: null,
    })) as any[]
    if (!unread.length) return { updated: 0 }
    const now = new Date()
    await this.updateMessages(
      unread.map((m) => ({ id: m.id, read_at: now })) as unknown as Parameters<this["updateMessages"]>[0]
    )
    for (const threadId of new Set(unread.map((m) => m.thread_id as string))) {
      await this.recountThreadUnread(threadId)
    }
    return { updated: unread.length }
  }

  async markThreadRead(threadId: string): Promise<any> {
    const unread = (await this.listMessages({
      thread_id: threadId,
      direction: "inbound",
      read_at: null,
    })) as any[]
    if (unread.length) {
      const now = new Date()
      await this.updateMessages(
        unread.map((m) => ({ id: m.id, read_at: now })) as unknown as Parameters<this["updateMessages"]>[0]
      )
    }
    return await this.recountThreadUnread(threadId)
  }

  async setMessageOrder(messageId: string, orderId: string | null): Promise<any> {
    const [msg] = (await this.listMessages({ id: messageId })) as any[]
    if (!msg) throw new Error(`Message not found: ${messageId}`)
    const patch: Record<string, unknown> = { id: messageId, order_id: orderId }
    if (msg.email_meta) patch.email_meta = { ...msg.email_meta, matched_by: "manual" }
    return await this.updateMessages(patch as unknown as Parameters<this["updateMessages"]>[0])
  }

  async countUnreadByOrder(
    orderIds: string[]
  ): Promise<Record<string, { total: number; unread: number }>> {
    const out: Record<string, { total: number; unread: number }> = {}
    for (const id of orderIds) out[id] = { total: 0, unread: 0 }
    if (!orderIds.length) return out
    const rows = (await this.listMessages(
      { order_id: orderIds },
      { select: ["id", "order_id", "direction", "read_at"] }
    )) as any[]
    for (const r of rows) {
      const c = out[r.order_id]
      if (!c) continue
      c.total += 1
      if (r.direction === "inbound" && !r.read_at) c.unread += 1
    }
    return out
  }

  /**
   * Aggregate counts for the nav badge + dashboard tile. Cheap enough to
   * call on every nav render at v1 volume; revisit with a materialized
   * counter if it ever shows up in slow-query logs.
   */
  async getInboxSummary(): Promise<{
    unread_total: number
    open_count: number
  }> {
    const openThreads = await this.listThreads({ status: "open" })
    let unread = 0
    for (const t of openThreads) {
      unread += (t as any).unread_count ?? 0
    }
    return { unread_total: unread, open_count: openThreads.length }
  }
}

export default ChatModuleService
