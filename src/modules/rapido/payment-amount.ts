/**
 * How much to record as paid on an order. Pure.
 *
 * Never more than what Medusa says is still outstanding (summary.pending_difference):
 * a retry after a half-finished write, a deposit already captured or a payment
 * staff recorded by hand must never become a second payment. Medusa's own
 * createOrderPaymentCollectionWorkflow doesn't check this.
 */
type SummaryLike =
  | {
      raw_pending_difference?: { value?: unknown; [key: string]: unknown } | null
      pending_difference?: unknown
    }
  | null
  | undefined

/** Outstanding amount in rupees, or null when it can't be read. */
export function pendingFromSummary(summary: SummaryLike): number | null {
  if (!summary) return null
  const raw = summary.raw_pending_difference?.value
  if (raw !== undefined && raw !== null) {
    const n = Number(raw)
    if (Number.isFinite(n)) return n
  }
  const p = summary.pending_difference
  if (p === undefined || p === null) return null
  const n = Number(p) // Number() calls valueOf() on a Medusa BigNumber
  return Number.isFinite(n) ? n : null
}

/**
 * Rupees to pay now: min(cod, outstanding), 0 when nothing is outstanding,
 * null when the outstanding amount is unknown (left for a human).
 */
export function amountToPay(cod: number, pending: number | null): number | null {
  if (pending === null) return null
  if (pending <= 0) return 0
  return Math.min(cod, pending)
}
