import type { Context, InferTypeOf } from "@medusajs/framework/types"
import {
  InjectManager,
  InjectTransactionManager,
  MedusaContext,
  MedusaError,
  MedusaService,
} from "@medusajs/framework/utils"

import {
  newVoucherCode,
  newVoucherToken,
  normalizeVoucherCode,
  voucherExpiry,
  voucherReturnExpiry,
  voucherStatus,
  type VoucherRequest,
} from "../../lib/gift-voucher"
import GiftVoucher from "./models/gift-voucher"
import GiftVoucherUse from "./models/gift-voucher-use"

export type GiftVoucherDTO = InferTypeOf<typeof GiftVoucher>
export type GiftVoucherUseDTO = InferTypeOf<typeof GiftVoucherUse>

export type SpendInput = {
  voucherId: string
  orderId: string
  orderDisplayId?: number | null
  /** The most to take: what the order still owes. */
  maxMur: number
  /**
   * Moving a use to the order that replaces the first one: up to what that
   * order used, the date doesn't matter, because it was fine then.
   */
  movedMur?: number
}

export type SpendResult = {
  voucher: GiftVoucherDTO
  usedMur: number
  balanceMur: number
  /** This order had already used the voucher: nothing moved now. */
  repeated: boolean
}

type SqlManager = { execute<T>(sql: string, params?: unknown[]): Promise<T> }
type LockedRow = {
  id: string
  status: string
  amount_mur: number
  balance_mur: number
  expires_at: Date | string | null
}

const NOT_USABLE: Record<string, string> = {
  pending: "This gift voucher isn't paid yet.",
  used: "This gift voucher has been used up.",
  expired: "This gift voucher has expired.",
  cancelled: "This gift voucher was cancelled.",
}

/** Why this voucher can't pay right now, in the shopper's words. Null when it can. */
export function voucherProblem(v: Parameters<typeof voucherStatus>[0], now: Date = new Date()): string | null {
  return NOT_USABLE[voucherStatus(v, now)] ?? null
}

export const ONE_PER_ORDER = "This order already has a gift voucher. Take it off first."

/**
 * Money rules: every balance change locks the order, then the voucher's row,
 * so two orders can't both spend one voucher and one order can't take two. It
 * writes one row in gift_voucher_use. Spending and giving back are safe to
 * repeat per order.
 */
class GiftVoucherModuleService extends MedusaService({ GiftVoucher, GiftVoucherUse }) {
  @InjectTransactionManager()
  async createRequest(
    input: VoucherRequest & { source: "website" | "admin" },
    @MedusaContext() ctx: Context = {},
  ): Promise<GiftVoucherDTO> {
    const { id } = (await this.createGiftVouchers(
      { ...input, code: newVoucherCode(), token: newVoucherToken(), status: "pending", balance_mur: input.amount_mur },
      ctx,
    )) as GiftVoucherDTO
    // Read back, so the database's own values (number, nulls) are on it.
    return this.fresh_(id, ctx)
  }

  @InjectManager()
  async findByCode(raw: unknown, @MedusaContext() ctx: Context = {}): Promise<GiftVoucherDTO | null> {
    const code = normalizeVoucherCode(raw)
    if (!code) return null
    const [voucher] = await this.listGiftVouchers({ code }, { take: 1 }, ctx)
    return (voucher as GiftVoucherDTO | undefined) ?? null
  }

  @InjectManager()
  async findByToken(token: string, @MedusaContext() ctx: Context = {}): Promise<GiftVoucherDTO | null> {
    const [voucher] = await this.listGiftVouchers({ token }, { take: 1 }, ctx)
    return (voucher as GiftVoucherDTO | undefined) ?? null
  }

  /** The money is in: the voucher works from now, for GIFT_VOUCHER_MONTHS. A second press changes nothing. */
  @InjectTransactionManager()
  async activate(
    id: string,
    paymentMethod: string,
    @MedusaContext() ctx: Context = {},
  ): Promise<{ voucher: GiftVoucherDTO; activated: boolean }> {
    const row = await this.lock_(id, ctx)
    if (row.status === "cancelled") {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "This voucher was cancelled. Make a new one.")
    }
    if (row.status === "active") return { voucher: await this.fresh_(id, ctx), activated: false }
    const now = new Date()
    await this.updateGiftVouchers(
      { id, status: "active", payment_method: paymentMethod, paid_at: now, expires_at: voucherExpiry(now) },
      ctx,
    )
    return { voucher: await this.fresh_(id, ctx), activated: true }
  }

  /** Only a voucher nobody has spent from: the buyer changed their mind, or never paid. */
  @InjectTransactionManager()
  async cancelVoucher(id: string, @MedusaContext() ctx: Context = {}): Promise<GiftVoucherDTO> {
    const row = await this.lock_(id, ctx)
    if (row.status !== "cancelled") {
      if (row.balance_mur < row.amount_mur) {
        throw new MedusaError(
          MedusaError.Types.NOT_ALLOWED,
          "Part of this voucher is already spent, so it can't be cancelled.",
        )
      }
      await this.updateGiftVouchers({ id, status: "cancelled", cancelled_at: new Date() }, ctx)
    }
    return this.fresh_(id, ctx)
  }

  /**
   * Pays for an order with the voucher: takes what the order owes, up to the
   * balance. An order that already used it keeps its first amount.
   */
  @InjectTransactionManager()
  async spend(input: SpendInput, @MedusaContext() ctx: Context = {}): Promise<SpendResult> {
    await this.lockOrder_(input.orderId, ctx)
    const row = await this.lock_(input.voucherId, ctx)
    const { net } = await this.orderUses_(input.orderId, ctx)
    const already = net.get(row.id) ?? 0
    if (already > 0) {
      return { voucher: await this.fresh_(row.id, ctx), usedMur: already, balanceMur: row.balance_mur, repeated: true }
    }
    if ([...net.values()].some((mur) => mur > 0)) {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, ONE_PER_ORDER)
    }
    let maxMur = Math.max(0, Math.round(input.maxMur))
    if (input.movedMur && voucherStatus(row) === "expired") {
      maxMur = Math.min(maxMur, Math.round(input.movedMur))
    } else {
      const problem = voucherProblem(row)
      if (problem) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, problem)
    }

    const usedMur = Math.min(row.balance_mur, maxMur)
    const balanceMur = row.balance_mur - usedMur
    if (usedMur > 0) {
      await this.move_(row.id, input.orderId, input.orderDisplayId ?? null, -usedMur, { balance_mur: balanceMur }, ctx)
    }
    return { voucher: await this.fresh_(row.id, ctx), usedMur, balanceMur, repeated: false }
  }

  /**
   * Puts back what an order used (cancelled order, voucher taken off). Safe to
   * repeat. `voucherId` is the last voucher the order had, also when its money
   * went back earlier. Null when it never had one.
   */
  @InjectTransactionManager()
  async giveBack(
    orderId: string,
    @MedusaContext() ctx: Context = {},
  ): Promise<{ voucherId: string; returnedMur: number } | null> {
    await this.lockOrder_(orderId, ctx)
    const { last, net } = await this.orderUses_(orderId, ctx)
    if (!last) return null
    let returnedMur = 0
    for (const [voucherId, mur] of net) {
      if (mur <= 0) continue
      const row = await this.lock_(voucherId, ctx)
      const soonest = voucherReturnExpiry(new Date())
      const extend = row.expires_at && new Date(row.expires_at) < soonest
      await this.move_(
        voucherId,
        orderId,
        last.order_display_id,
        mur,
        { balance_mur: row.balance_mur + mur, ...(extend ? { expires_at: soonest } : {}) },
        ctx,
      )
      returnedMur += mur
    }
    return { voucherId: last.voucher_id, returnedMur }
  }

  /** For the admin page's tiles: money received, and how much of it is still to spend. */
  @InjectManager()
  async totals(@MedusaContext() ctx: Context = {}): Promise<{
    pending_count: number
    sold_mur: number
    to_spend_mur: number
  }> {
    const [row] = await this.sql_(ctx).execute<Record<string, string>[]>(
      `select
         count(*) filter (where status = 'pending') as pending_count,
         coalesce(sum(amount_mur) filter (where status = 'active'), 0) as sold_mur,
         coalesce(sum(balance_mur) filter (where status = 'active' and (expires_at is null or expires_at >= now())), 0) as to_spend_mur
       from gift_voucher where deleted_at is null`,
    )
    return {
      pending_count: Number(row.pending_count),
      sold_mur: Number(row.sold_mur),
      to_spend_mur: Number(row.to_spend_mur),
    }
  }

  private sql_(ctx: Context): SqlManager {
    return (ctx.transactionManager ?? ctx.manager) as SqlManager
  }

  private async fresh_(id: string, ctx: Context): Promise<GiftVoucherDTO> {
    return (await this.retrieveGiftVoucher(id, {}, ctx)) as GiftVoucherDTO
  }

  private async lock_(id: string, ctx: Context): Promise<LockedRow> {
    const [row] = await this.sql_(ctx).execute<LockedRow[]>(
      "select id, status, amount_mur, balance_mur, expires_at from gift_voucher where id = ? and deleted_at is null for update",
      [id],
    )
    if (!row) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Gift voucher not found.")
    return row
  }

  /** One voucher step at a time per order, until the transaction ends. */
  private async lockOrder_(orderId: string, ctx: Context): Promise<void> {
    await this.sql_(ctx).execute("select pg_advisory_xact_lock(hashtextextended(?, 0))", [`gift_voucher:${orderId}`])
  }

  /** The order's newest ledger row, and what each voucher still pays on it. */
  private async orderUses_(
    orderId: string,
    ctx: Context,
  ): Promise<{ last: GiftVoucherUseDTO | undefined; net: Map<string, number> }> {
    const uses = (await this.listGiftVoucherUses(
      { order_id: orderId },
      { order: { created_at: "DESC" } },
      ctx,
    )) as GiftVoucherUseDTO[]
    const net = new Map<string, number>()
    for (const u of uses) net.set(u.voucher_id, (net.get(u.voucher_id) ?? 0) - u.amount_mur)
    return { last: uses[0], net }
  }

  private async move_(
    voucherId: string,
    orderId: string,
    orderDisplayId: number | null,
    amountMur: number,
    after: { balance_mur: number; expires_at?: Date },
    ctx: Context,
  ): Promise<void> {
    await this.updateGiftVouchers({ id: voucherId, ...after }, ctx)
    await this.createGiftVoucherUses(
      {
        voucher_id: voucherId,
        order_id: orderId,
        order_display_id: orderDisplayId,
        amount_mur: amountMur,
        balance_after_mur: after.balance_mur,
      },
      ctx,
    )
  }
}

export default GiftVoucherModuleService
