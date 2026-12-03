import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { CHAT_MODULE } from "../../modules/chat"

const RECENT_ORDER_DAYS = 60
const REPLY_PREFIX = /^\s*re\s*:/i
const DAY_MS = 24 * 60 * 60 * 1000

export function extractOrderNumber(subject: string | null): number | null {
  if (!subject) return null
  const m = /#\s?(\d{3,7})\b/.exec(subject)
  return m ? Number(m[1]) : null
}

export type OrderLookup = {
  findOrderIdByEmailMessageIds(ids: string[]): Promise<string | null>
  findOrderEmailById(orderId: string): Promise<string | null>
  findOrderByDisplayId(n: number): Promise<{ id: string; email: string | null } | null>
  findRecentOrderByEmail(email: string, days: number): Promise<{ id: string } | null>
  hasAnyOrderByEmail(email: string): Promise<boolean>
}

export type OrderMatch =
  | {
      kind: "order"
      orderId: string
      by: "thread" | "subject" | "recent_order"
      differentSender: boolean
    }
  | { kind: "customer_no_order" }
  | { kind: "unknown" }

export async function matchOrder(
  lookup: OrderLookup,
  input: {
    subject: string | null
    fromAddress: string
    inReplyTo: string | null
    references: string[]
  },
): Promise<OrderMatch> {
  const from = input.fromAddress.toLowerCase()

  const ids = [
    ...new Set(
      [input.inReplyTo, ...input.references].filter(
        (x): x is string => typeof x === "string" && x.length > 0,
      ),
    ),
  ]
  if (ids.length > 0) {
    const orderId = await lookup.findOrderIdByEmailMessageIds(ids)
    if (orderId) {
      const orderEmail = await lookup.findOrderEmailById(orderId)
      return {
        kind: "order",
        orderId,
        by: "thread",
        differentSender: !!orderEmail && orderEmail.toLowerCase() !== from,
      }
    }
  }

  const n = extractOrderNumber(input.subject)
  if (n !== null) {
    const order = await lookup.findOrderByDisplayId(n)
    if (order) {
      const differentSender = (order.email ?? "").toLowerCase() !== from
      // A stranger (no orders at all) must be replying ("Re:"): a bare "#1234"
      // in a supplier mail ("Invoice #1234") must not land on a customer order.
      const stranger =
        differentSender && !(await lookup.hasAnyOrderByEmail(from))
      if (!stranger || REPLY_PREFIX.test(input.subject ?? "")) {
        return { kind: "order", orderId: order.id, by: "subject", differentSender }
      }
    }
  }

  const recent = await lookup.findRecentOrderByEmail(from, RECENT_ORDER_DAYS)
  if (recent) {
    return { kind: "order", orderId: recent.id, by: "recent_order", differentSender: false }
  }

  if (await lookup.hasAnyOrderByEmail(from)) return { kind: "customer_no_order" }
  return { kind: "unknown" }
}

// Escape LIKE wildcards (and the escape char itself) so an address matches literally.
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => "\\" + c)
}

type OrderRow = { id: string; email?: string | null; status?: string | null }

export function createOrderLookup(
  container: MedusaContainer,
  opts: { now?: () => Date } = {},
): OrderLookup {
  const now = opts.now ?? (() => new Date())
  const query = () => container.resolve(ContainerRegistrationKeys.QUERY) as any
  const chat = () => container.resolve(CHAT_MODULE) as any

  return {
    async findOrderIdByEmailMessageIds(ids) {
      if (ids.length === 0) return null
      const messages = (await chat().listMessages(
        { external_id: ids },
        { select: ["id", "order_id", "created_at"], order: { created_at: "DESC" } },
      )) as Array<{ order_id: string | null; created_at: Date | string }>
      const withOrder = messages
        .filter((m) => !!m.order_id)
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      return withOrder[0]?.order_id ?? null
    },

    async findOrderEmailById(orderId) {
      const { data } = await query().graph({
        entity: "order",
        fields: ["id", "email"],
        filters: { id: orderId },
        pagination: { take: 1 },
      })
      return (data as OrderRow[])[0]?.email ?? null
    },

    async findOrderByDisplayId(n) {
      const { data } = await query().graph({
        entity: "order",
        fields: ["id", "email"],
        filters: { display_id: n },
        pagination: { take: 1 },
      })
      const o = (data as OrderRow[])[0]
      return o ? { id: o.id, email: o.email ?? null } : null
    },

    async findRecentOrderByEmail(email, days) {
      const since = new Date(now().getTime() - days * DAY_MS).toISOString()
      const { data } = await query().graph({
        entity: "order",
        fields: ["id", "status", "created_at"],
        filters: { email: { $ilike: escapeLike(email) }, created_at: { $gte: since } },
        pagination: { order: { created_at: "DESC" }, take: 20 },
      })
      const o = (data as OrderRow[]).find((r) => r.status !== "canceled")
      return o ? { id: o.id } : null
    },

    async hasAnyOrderByEmail(email) {
      const { data } = await query().graph({
        entity: "order",
        fields: ["id"],
        filters: { email: { $ilike: escapeLike(email) } },
        pagination: { take: 1 },
      })
      return (data as OrderRow[]).length > 0
    },
  }
}
