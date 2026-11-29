/**
 * What a Rapido order state means for the Doll Up order. Pure: no Medusa, no
 * network. apply-sync.ts performs the writes; the dry run prints `changes`.
 *
 * Rules (spec docs/superpowers/specs/2026-11-29-rapido-settlements-design.md):
 * - Rapido's status, cod status, tracking and the sync time are always stored.
 * - The first time Rapido says DELIVERED (no rapido_delivered_at yet), the
 *   order is marked delivered (unless Doll Up already shows it delivered) and,
 *   when Rapido collected cash and the order was created on/after 2 Nov 2026:
 *   - unpaid → paid for the collected amount, method "Juice / Bank Transfer"
 *     (Rapido pays out by bank; a cash statement switches it back later);
 *   - staff-default "Cash" → "Juice / Bank Transfer", unless a cash statement
 *     set it (rapido_settlement.via === "cash");
 *   - any other method (Card, Other, a bank one) stays.
 * - Prepaid orders (codAmount 0) and orders created before 2 Nov never get a
 *   payment or a payment_method change: filed VAT quarters stay as they are.
 */
import type { RapidoOrderState } from "./client"
import { isDeliveredStatus } from "./delivered-status"

/** Rapido's relaunch (whole rupees). Orders before it keep their payment method. */
export const RULE_START = "2026-11-02"
const RULE_START_MS = Date.parse(`${RULE_START}T00:00:00+04:00`)

export const BANK_METHOD = "Juice / Bank Transfer"
/** Legacy values that already count as bank for the VAT export. */
const BANK_METHODS = new Set([BANK_METHOD, "MCB Juice", "Bank Transfer"])

export type OrderSnapshot = {
  id: string
  displayId: number | null
  createdAt: string
  /**
   * The date the 2 Nov rule is checked against: the creation date of the
   * root original when this order is a heavy edit (metadata.replaces_order_id
   * chain, as the VAT export dates it), else createdAt. null = the original
   * can't be found, so the payment method is kept.
   */
  ruleDate: string | null
  metadata: Record<string, unknown>
  /** Doll Up already shows it delivered (see isDeliveredSnapshot). */
  delivered: boolean
}

export type SyncPlan = {
  /** Patch to merge into order.metadata ("" removes a key). */
  metadata: Record<string, unknown>
  markDelivered: boolean
  /** Rupees to record as paid, or null for no payment. */
  payCod: number | null
  /** Human-readable lines for the dry run. */
  changes: string[]
}

export function isBankMethod(method: unknown): boolean {
  return typeof method === "string" && BANK_METHODS.has(method)
}

/** True when the order was created on/after 2 Nov 2026, Mauritius time. */
export function paymentRuleApplies(ruleDate: string | null): boolean {
  if (!ruleDate) return false
  const ms = Date.parse(ruleDate)
  return Number.isFinite(ms) && ms >= RULE_START_MS
}

/** How a statement set this order's method; a prepaid record set nothing. */
function settlementVia(meta: Record<string, unknown>): string | null {
  const s = meta.rapido_settlement
  if (s && typeof s === "object" && (s as { prepaid?: unknown }).prepaid === true) return null
  if (s && typeof s === "object" && "via" in s) {
    const via = (s as { via?: unknown }).via
    return typeof via === "string" ? via : null
  }
  return null
}

export function planRapidoSync(
  order: OrderSnapshot,
  rapido: RapidoOrderState,
  now: Date,
  opts: { statusOnly?: boolean } = {},
): SyncPlan {
  const meta = order.metadata ?? {}
  const patch: Record<string, unknown> = {
    rapido_status: rapido.status,
    rapido_cod_status: rapido.codStatus ?? "",
    rapido_synced_at: now.toISOString(),
  }
  const changes: string[] = []
  let markDelivered = false
  let payCod: number | null = null

  const tracking = rapido.trackingNumbers[0]
  if (tracking) patch.rapido_tracking = tracking

  const prevStatus = typeof meta.rapido_status === "string" ? meta.rapido_status : ""
  if (prevStatus !== rapido.status) {
    changes.push(`rapido_status ${prevStatus || "(none)"} → ${rapido.status}`)
  }

  // statusOnly: until the catch-up is approved, events only store Rapido's
  // status; the catch-up then applies DELIVERED (rapido_delivered_at unset).
  const firstDelivered =
    !opts.statusOnly && isDeliveredStatus(rapido.status) && !meta.rapido_delivered_at
  if (!firstDelivered) {
    return { metadata: patch, markDelivered, payCod, changes }
  }

  patch.rapido_delivered_at = now.toISOString()
  if (!order.delivered) {
    markDelivered = true
    changes.push("mark delivered")
  }

  if (rapido.codAmount <= 0 || !paymentRuleApplies(order.ruleDate)) {
    return { metadata: patch, markDelivered, payCod, changes }
  }

  if (meta.sale_type !== "paid") {
    payCod = rapido.codAmount
    patch.sale_type = "paid"
    patch.rapido_payment_auto = true
    changes.push(`mark paid Rs ${rapido.codAmount}`)
  }

  const method = typeof meta.payment_method === "string" ? meta.payment_method : ""
  const toBank =
    method === "" || (method === "Cash" && settlementVia(meta) !== "cash")
  if (toBank && !isBankMethod(method)) {
    patch.payment_method = BANK_METHOD
    changes.push(`payment_method ${method || "(none)"} → ${BANK_METHOD}`)
  }

  return { metadata: patch, markDelivered, payCod, changes }
}
