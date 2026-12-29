import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils"

import { GIFT_VOUCHER_MODULE } from "../modules/gift-voucher"
import type GiftVoucherModuleService from "../modules/gift-voucher/service"
import { voucherProblem } from "../modules/gift-voucher/service"
import { orderVoucherMur, voucherLast4 } from "./gift-voucher"
import { escapeTelegramHtml, sendTelegram } from "./telegram"

/**
 * Vouchers on orders. On an order's metadata:
 *   gift_voucher_id / gift_voucher_last4 / gift_voucher_mur   what it paid
 *   gift_voucher_returned_mur                                 order cancelled, given back
 * On a website cart: gift_voucher_code (typed by the shopper) and
 * gift_voucher_balance_mur (the balance shown).
 *
 * A shopper can write anything into their cart's metadata, and Medusa copies it
 * onto the order. So nothing here trusts those keys: the code is looked up
 * again and the amount is worked out when the order is created. The code then
 * comes off the cart too: anyone with an order's link can read its cart.
 */
export const VOUCHER_CART_KEYS = ["gift_voucher_code", "gift_voucher_balance_mur", "gift_voucher_last4"] as const
const VOUCHER_KEYS = [
  ...VOUCHER_CART_KEYS,
  "gift_voucher_id",
  "gift_voucher_mur",
  "gift_voucher_returned_mur",
] as const

type Meta = Record<string, unknown>
type OrderLike = { id: string; display_id: number | null; status: string; total: number; metadata: Meta }

export function voucherService(container: MedusaContainer): GiftVoucherModuleService {
  return container.resolve<GiftVoucherModuleService>(GIFT_VOUCHER_MODULE)
}

/** Medusa merges metadata and drops a key sent as "": the only way to delete one. */
function cleared(meta: Meta, keys: readonly string[] = VOUCHER_KEYS): Meta {
  return Object.fromEntries(keys.filter((k) => k in meta).map((k) => [k, ""]))
}

async function loadOrder(container: MedusaContainer, orderId: string): Promise<OrderLike> {
  // retrieveOrder, not query.graph: only it works out the totals.
  const order = await container.resolve(Modules.ORDER).retrieveOrder(orderId, {
    select: ["id", "display_id", "status", "total", "metadata"],
  })
  return {
    id: order.id,
    display_id: (order as { display_id?: number | null }).display_id ?? null,
    status: order.status,
    total: Math.round(Number(order.total ?? 0)),
    metadata: (order.metadata ?? {}) as Meta,
  }
}

async function writeMeta(container: MedusaContainer, orderId: string, patch: Meta): Promise<void> {
  if (Object.keys(patch).length === 0) return
  await container.resolve(Modules.ORDER).updateOrders(orderId, { metadata: patch })
}

/** What the order still owes before any voucher: a deposit and an exchange credit come off first. */
export function orderOwesMur(order: Pick<OrderLike, "total" | "metadata">): number {
  const amount = (v: unknown) => (typeof v === "number" && v > 0 ? Math.round(v) : 0)
  const deposit = order.metadata.sale_type === "deposit" ? amount(order.metadata.deposit_mur) : 0
  return Math.max(0, order.total - deposit - amount(order.metadata.exchange_credit_mur))
}

export const CODE_UNKNOWN = "We can't find this gift voucher. Please check the code."
export const BALANCE_CHANGED =
  "This gift voucher has less left on it than when you added it. Please remove it and add it again."
export const PREORDER_REFUSED = "Gift vouchers can't be used on pre-orders."
export const ORDER_CANCELLED = "This order is cancelled."

const refusal = (message: string) => new MedusaError(MedusaError.Types.NOT_ALLOWED, message)

export type VoucherOnOrder = { usedMur: number; balanceMur: number; last4: string; owesMur: number }

/** Pays the order with the voucher and writes the amount on it: both happen, or neither. */
export async function payOrderWithVoucher(
  container: MedusaContainer,
  input: {
    orderId: string
    voucherId: string
    /** What the replaced order used (see SpendInput). */
    movedMur?: number
    /** The balance the shopper was shown: paying less than that is refused. */
    shownMur?: number
  },
): Promise<VoucherOnOrder> {
  const order = await loadOrder(container, input.orderId)
  // A cancelled order never gives its voucher back again, so the money would be stuck on it.
  if (order.status === "canceled") throw refusal(ORDER_CANCELLED)
  const owesMur = orderOwesMur(order)
  const { voucher, usedMur, balanceMur, repeated } = await voucherService(container).spend({
    voucherId: input.voucherId,
    orderId: order.id,
    orderDisplayId: order.display_id,
    maxMur: owesMur,
    movedMur: input.movedMur,
  })
  const last4 = voucherLast4(voucher.code)
  try {
    if (usedMur < Math.min(input.shownMur ?? 0, owesMur)) throw refusal(BALANCE_CHANGED)
    await writeMeta(container, order.id, {
      ...cleared(order.metadata),
      ...(usedMur > 0
        ? { gift_voucher_id: voucher.id, gift_voucher_last4: last4, gift_voucher_mur: usedMur }
        : {}),
    })
  } catch (err) {
    if (!repeated) await undoVoucherSpend(container, order.id)
    throw err
  }
  return { usedMur, balanceMur, last4, owesMur }
}

/** An order that couldn't go through: its voucher money goes back. */
export async function undoVoucherSpend(container: MedusaContainer, orderId: string): Promise<void> {
  await returnOrAlert(container, orderId, () => voucherService(container).giveBack(orderId))
}

/**
 * Money has to come back from an order that is gone, where nobody would see it
 * is missing. So: three tries, then the team is told. Null when all failed.
 */
export async function returnOrAlert<T>(
  container: MedusaContainer,
  orderId: string,
  work: () => Promise<T>,
): Promise<T | null> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work()
    } catch (err) {
      const reason = (err as Error)?.message ?? String(err)
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(`[gift-voucher] could not give back the voucher of ${orderId} (try ${attempt}): ${reason}`)
      if (attempt < 3) {
        await new Promise((done) => setTimeout(done, attempt * 500))
        continue
      }
      await sendTelegram(
        [
          "⚠️ <b>Gift voucher money not returned</b>",
          `Order <code>${escapeTelegramHtml(orderId)}</code> is cancelled or never went through, but the money it took from a gift voucher didn't go back.`,
          "Open Gift vouchers in the admin, find the voucher and check its history before the customer uses it again.",
          `Reason: ${escapeTelegramHtml(reason)}`,
        ].join("\n"),
      )
      return null
    }
  }
}

/**
 * Website checkout, as the order is created. Every gift_voucher_* key that
 * came from the cart is dropped, on the order and on the cart; a real code
 * pays, anything else pays nothing. Null when the cart had none of them.
 * `cartVoucher` is what the cart had, to put back if the order is undone.
 */
export async function settleCartVoucherOnOrder(
  container: MedusaContainer,
  orderId: string,
  cartId: string,
): Promise<{ paid: VoucherOnOrder | null; cartVoucher: Meta } | null> {
  const order = await loadOrder(container, orderId)
  const patch = cleared(order.metadata)
  if (Object.keys(patch).length === 0) return null
  const code = cartVoucherCode(order.metadata)
  let paid: VoucherOnOrder | null = null
  if (code) {
    const voucher = await voucherService(container).findByCode(code)
    if (!voucher) throw refusal(CODE_UNKNOWN)
    paid = await payOrderWithVoucher(container, {
      orderId,
      voucherId: voucher.id,
      // The bag was checked just before, but another order may have come first.
      shownMur: Number(order.metadata.gift_voucher_balance_mur) || 0,
    })
  } else {
    await writeMeta(container, orderId, patch)
  }
  try {
    return { paid, cartVoucher: await clearCartVoucher(container, cartId) }
  } catch (err) {
    if (paid) await undoVoucherSpend(container, orderId)
    throw err
  }
}

async function clearCartVoucher(container: MedusaContainer, cartId: string): Promise<Meta> {
  const carts = container.resolve(Modules.CART)
  const { metadata } = await carts.retrieveCart(cartId, { select: ["id", "metadata"] })
  const patch = cleared(metadata ?? {}, VOUCHER_CART_KEYS)
  if (Object.keys(patch).length > 0) await carts.updateCarts(cartId, { metadata: patch })
  return Object.fromEntries(Object.keys(patch).map((k) => [k, metadata?.[k]]))
}

/**
 * The voucher code on a bag. Not on a pre-order: those can't be paid with a
 * voucher and their checkout has no place to take one off, so it is ignored.
 */
function cartVoucherCode(meta: Meta): string | null {
  const code = meta.gift_voucher_code
  return typeof code === "string" && code && meta.cart_type !== "preorder" ? code : null
}

/**
 * Before the order is created: refuse a voucher that stopped working, or that
 * would now pay less than the shopper was shown. Null = fine.
 */
export async function cartVoucherProblem(
  container: MedusaContainer,
  cart: { metadata?: Meta | null; total?: unknown },
): Promise<string | null> {
  const meta = cart.metadata ?? {}
  const code = cartVoucherCode(meta)
  if (!code) return null
  const voucher = await voucherService(container).findByCode(code)
  if (!voucher) return CODE_UNKNOWN
  const problem = voucherProblem(voucher)
  if (problem) return problem
  const shown = Math.min(Number(meta.gift_voucher_balance_mur) || 0, Number(cart.total ?? 0) || 0)
  return voucher.balance_mur < shown ? BALANCE_CHANGED : null
}

/** The voucher comes off the order and its money goes back on the voucher. */
export async function takeVoucherOffOrder(
  container: MedusaContainer,
  orderId: string,
  opts: { cancelled?: boolean } = {},
): Promise<number> {
  const back = await voucherService(container).giveBack(orderId)
  if (!back) return 0
  const order = await loadOrder(container, orderId)
  const paid = orderVoucherMur(order.metadata)
  if (paid > 0) {
    await writeMeta(container, orderId, {
      ...cleared(order.metadata),
      // Kept on a cancelled order only: reopening it puts the voucher back on.
      ...(opts.cancelled ? { gift_voucher_returned_mur: paid } : {}),
    })
  }
  return back.returnedMur
}

/**
 * An edited or reopened order is a new order in Medusa: move the voucher from
 * the old one to it. Null when the old order had none (or it was taken off).
 */
export async function moveVoucherToOrder(
  container: MedusaContainer,
  fromOrderId: string,
  toOrderId: string,
): Promise<(VoucherOnOrder & { hadMur: number }) | null> {
  const from = await loadOrder(container, fromOrderId)
  const had = orderVoucherMur(from.metadata) || Number(from.metadata.gift_voucher_returned_mur) || 0
  if (had <= 0) return null
  // Asks the ledger for the voucher, and gives the money back if the
  // cancellation's own event hasn't done it yet.
  const back = await voucherService(container).giveBack(fromOrderId)
  if (!back) return null
  const moved = await payOrderWithVoucher(container, { orderId: toOrderId, voucherId: back.voucherId, movedMur: had })
  return { ...moved, hadMur: had }
}
