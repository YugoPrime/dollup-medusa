/**
 * Whole-rupee Website Sunday discounts (spec §3). Medusa never rounds a
 * percentage promotion, and Doll Up prices sit on a Rs 5 grid, so 10% leaves
 * 50 cents on about half the lines. Each Sunday adjustment is rounded UP to
 * the next rupee (in the shopper's favour), per line, never past the line's
 * subtotal. Other promotions keep their own amounts.
 */
import { isWebsiteSundayCode } from "./website-sunday"

export type RoundItem = {
  id: string
  /** unit_price × quantity, before any discount. */
  subtotal: number
  adjustments: { id: string; code: string | null; amount: number }[]
}

export type AdjustmentUpdate = { id: string; item_id: string; amount: number }

// Float noise from Medusa's BigNumber → number conversion (e.g. 97.50000000001).
const EPS = 1e-6

function ceilRupee(amount: number): number {
  const nearest = Math.round(amount)
  return Math.abs(amount - nearest) < EPS ? nearest : Math.ceil(amount)
}

function isWhole(amount: number): boolean {
  return Math.abs(amount - Math.round(amount)) < EPS
}

export function roundSundayAdjustments(items: RoundItem[]): AdjustmentUpdate[] {
  const updates: AdjustmentUpdate[] = []
  for (const item of items) {
    for (const adj of item.adjustments) {
      if (!isWebsiteSundayCode(adj.code)) continue
      if (isWhole(adj.amount)) continue
      const others = item.adjustments
        .filter((a) => a.id !== adj.id)
        .reduce((sum, a) => sum + a.amount, 0)
      const rounded = ceilRupee(adj.amount)
      if (rounded + others > item.subtotal + EPS) continue
      updates.push({ id: adj.id, item_id: item.id, amount: rounded })
    }
  }
  return updates
}

export function hasFractionalSundayDiscount(items: RoundItem[]): boolean {
  return items.some((item) =>
    item.adjustments.some((a) => isWebsiteSundayCode(a.code) && !isWhole(a.amount)),
  )
}

/**
 * The list for cartModule.setLineItemAdjustments: Medusa soft-deletes every
 * existing adjustment of the cart that is NOT in the list (loyalty included),
 * so every adjustment goes back by id; only the rounded ones carry an amount.
 */
export function adjustmentUpserts(
  items: RoundItem[],
  updates: AdjustmentUpdate[],
): { id: string; item_id: string; amount?: number }[] {
  const byId = new Map(updates.map((u) => [u.id, u.amount]))
  return items.flatMap((item) =>
    item.adjustments.map((adj) =>
      byId.has(adj.id)
        ? { id: adj.id, item_id: item.id, amount: byId.get(adj.id)! }
        : { id: adj.id, item_id: item.id },
    ),
  )
}

type Numeric = number | string | { valueOf(): number | string } | null | undefined

type CartLike = {
  items?:
    | {
        id: string
        unit_price?: Numeric
        quantity?: Numeric
        adjustments?: { id: string; code?: string | null; amount?: Numeric }[] | null
      }[]
    | null
}

/** Medusa amounts are BigNumber instances: Number() calls valueOf (never read `.value`). */
const num = (v: Numeric): number => Number(v ?? 0)

export function toRoundItems(cart: CartLike): RoundItem[] {
  return (cart.items ?? []).map((item) => ({
    id: item.id,
    subtotal: num(item.unit_price) * num(item.quantity),
    adjustments: (item.adjustments ?? []).map((a) => ({
      id: a.id,
      code: a.code ?? null,
      amount: num(a.amount),
    })),
  }))
}

/**
 * The refresh hook's body. Rounding is cosmetic next to a working cart: any
 * failure is handed to onError (log + Telegram) and never thrown, so
 * add-to-bag, cart updates and checkout keep working. The completion check
 * in complete-cart-validate-hook.ts still flags an order left with cents.
 */
export async function roundCartSundayDiscounts(
  cartId: string,
  deps: {
    retrieveCart(id: string): Promise<CartLike & { id: string }>
    setLineItemAdjustments(cartId: string, data: { id: string; item_id: string; amount?: number }[]): Promise<unknown>
    onError(err: unknown): void | Promise<void>
  },
): Promise<void> {
  try {
    const cart = await deps.retrieveCart(cartId)
    const items = toRoundItems(cart)
    const updates = roundSundayAdjustments(items)
    if (!updates.length) return
    await deps.setLineItemAdjustments(cart.id, adjustmentUpserts(items, updates))
  } catch (err) {
    try {
      await deps.onError(err)
    } catch {
      // reporting must not break the cart either
    }
  }
}
