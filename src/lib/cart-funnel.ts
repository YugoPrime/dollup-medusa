import type { PgRaw } from "./loyalty-maintenance"

/**
 * Website shopping numbers for the dollup-admin /reports/traffic page, read
 * from carts. Only the storefront (and its mystery-box page) creates carts;
 * DM orders never do, so these are website shoppers only.
 *
 * The storefront creates many EMPTY carts (bots, first visits), so a cart
 * counts only once something went in the bag. Removed line items still count:
 * the shopper did add something. Days are Mauritius days of cart creation.
 *
 * Email and shipping address are NOT used as a "reached checkout" step: the
 * address is on almost every cart with items, and the email arrives with a
 * login. The admin takes "opened checkout" from page views instead.
 */

export type CartFunnelDay = { day: string; added: number; ordered: number }
export type CartFunnelProduct = { product_id: string; carts: number }
export type CartFunnel = {
  from: string
  days: CartFunnelDay[]
  products: CartFunnelProduct[]
  /** Mauritius day of the oldest cart with an item: no data before it. */
  first_day: string | null
}

const FROM_MU = `(?::date)::timestamp at time zone 'Indian/Mauritius'`

const SQL = {
  days: `
    select to_char((c.created_at at time zone 'Indian/Mauritius')::date, 'YYYY-MM-DD') as day,
           count(*)::int as added,
           count(c.completed_at)::int as ordered
    from cart c
    where c.created_at >= ${FROM_MU}
      and exists (select 1 from cart_line_item li where li.cart_id = c.id)
    group by 1
    order by 1`,
  products: `
    select li.product_id, count(distinct li.cart_id)::int as carts
    from cart_line_item li
    join cart c on c.id = li.cart_id
    where c.created_at >= ${FROM_MU}
      and li.product_id is not null
    group by li.product_id`,
  first: `
    select to_char(min(c.created_at at time zone 'Indian/Mauritius')::date, 'YYYY-MM-DD') as day
    from cart c
    where exists (select 1 from cart_line_item li where li.cart_id = c.id)`,
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** "2026-09-01" when valid and not in the future, else null. */
export function parseFromDay(raw: unknown, today: string): string | null {
  if (typeof raw !== "string" || !DAY.test(raw)) return null
  const t = Date.parse(`${raw}T00:00:00Z`)
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== raw) return null
  if (raw > today) return null
  return raw
}

export async function getCartFunnel(pg: PgRaw, from: string): Promise<CartFunnel> {
  const [days, products, first] = await Promise.all([
    pg.raw(SQL.days, [from]),
    pg.raw(SQL.products, [from]),
    pg.raw(SQL.first),
  ])
  return {
    from,
    days: days.rows.map((r) => ({
      day: String(r.day),
      added: Number(r.added) || 0,
      ordered: Number(r.ordered) || 0,
    })),
    products: products.rows.map((r) => ({
      product_id: String(r.product_id),
      carts: Number(r.carts) || 0,
    })),
    first_day: first.rows[0]?.day ? String(first.rows[0].day) : null,
  }
}
