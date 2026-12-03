// Customer lookup for dollup-admin (global search, the New-order phone check,
// the DM order panel). The admin used to scan only the newest 200 orders,
// which by December 2026 reached back about 8 days, and Medusa's own `q`
// search compares the stored text, so "59416359" never finds "5941 6359"
// (a third of the stored phones have spaces). This matches the same way the
// admin does, on every order: the typed text inside "first last", or the
// typed digits inside the phone's digits.

const MIN_QUERY = 2
const MAX_QUERY = 100
const DEFAULT_LIMIT = 200
const MAX_LIMIT = 500

type AddressLike = {
  first_name?: string | null
  last_name?: string | null
  phone?: string | null
  city?: string | null
  address_1?: string | null
}

type OrderLike = {
  id: string
  // A number in the database; query.graph's generated types call it a string.
  display_id?: number | string | null
  created_at?: unknown
  email?: string | null
  metadata?: Record<string, unknown> | null
  shipping_address?: AddressLike | null
}

export type CustomerOrder = {
  id: string
  display_id: number | null
  created_at: string | null
  email: string | null
  shipping_address: {
    first_name: string | null
    last_name: string | null
    phone: string | null
    city: string | null
    address_1: string | null
  }
  metadata: { pseudo?: unknown }
}

export function parseCustomerSearch(
  query: Record<string, unknown>,
): { q: string; limit: number } | { error: string } {
  if (typeof query.q !== "string") return { error: "q is required" }
  const q = query.q.trim()
  if (q.length < MIN_QUERY) return { error: `q needs at least ${MIN_QUERY} characters` }
  if (q.length > MAX_QUERY) return { error: `q can't be longer than ${MAX_QUERY} characters` }

  let limit = DEFAULT_LIMIT
  if (query.limit !== undefined) {
    const n = typeof query.limit === "string" && /^\d+$/.test(query.limit) ? Number(query.limit) : Number.NaN
    if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) {
      return { error: `limit must be a whole number from 1 to ${MAX_LIMIT}` }
    }
    limit = n
  }
  return { q, limit }
}

function toMs(value: unknown): number {
  if (value instanceof Date) return value.getTime()
  return typeof value === "string" ? Date.parse(value) : Number.NaN
}

const digitsOf = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "")

function orderNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Matching orders, newest first, shaped as the admin reads them. */
export function searchCustomerOrders(
  orders: OrderLike[],
  query: string,
  limit: number,
): CustomerOrder[] {
  const q = query.trim()
  const needle = q.toLowerCase()
  const qDigits = digitsOf(q)

  return orders
    .filter((o) => {
      const a = o.shipping_address
      if (!a) return false
      const phoneDigits = digitsOf(a.phone)
      if (!phoneDigits) return false
      const name = [a.first_name, a.last_name].filter(Boolean).join(" ").trim()
      const byName = name !== "" && name.toLowerCase().includes(needle)
      const byPhone = qDigits !== "" && phoneDigits.includes(qDigits)
      return byName || byPhone
    })
    .sort((x, y) => (toMs(y.created_at) || 0) - (toMs(x.created_at) || 0))
    .slice(0, limit)
    .map((o) => {
      const a = o.shipping_address!
      const ms = toMs(o.created_at)
      const pseudo = o.metadata?.pseudo
      return {
        id: o.id,
        display_id: orderNumber(o.display_id),
        created_at: Number.isNaN(ms) ? null : new Date(ms).toISOString(),
        email: o.email ?? null,
        shipping_address: {
          first_name: a.first_name ?? null,
          last_name: a.last_name ?? null,
          phone: a.phone ?? null,
          city: a.city ?? null,
          address_1: a.address_1 ?? null,
        },
        metadata: pseudo !== undefined ? { pseudo } : {},
      }
    })
}
