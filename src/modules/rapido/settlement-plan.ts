/**
 * Rapido settlement statements (the Statement PDF from Rapido → Finance,
 * parsed by dollup-admin into RapidoStatement). Pure: plan what applying one
 * means for each order, validate the body, group history.
 *
 * Rules (spec section 3):
 * - Each cash line's order records the settlement and how the customer paid.
 * - Bank statement → "Juice / Bank Transfer", cash statement → "Cash": the
 *   statement wins over a staff-default method, because uploading is Rahvi's
 *   own act. Never for orders created before 2 Nov 2026 (filed VAT quarters),
 *   never for Card / Other.
 * - An order not marked paid yet gets marked paid for its line's COD.
 * - Prepaid orders come only from the statement's note. They record the
 *   settlement as fee only (cod 0, prepaid) so the history shows every
 *   delivery the invoice covers; their payment and method never change, and
 *   a record from another statement on them is kept.
 * - A statement is "already applied" when every matched order (cash and
 *   prepaid) carries it.
 *
 * RapidoStatement must stay identical to dollup-admin src/lib/rapido-statement.ts.
 */
import { pickRapidoNumber } from "./find-orders"
import {
  BANK_METHOD,
  isBankMethod,
  paymentRuleApplies,
  type OrderSnapshot,
} from "./sync-plan"

export type RapidoStatement = {
  statementNo: string
  settlementDate: string
  coveredFrom: string
  coveredTo: string
  via: "bank" | "cash"
  reference: string | null
  lines: {
    orderNumber: string
    date: string
    /** Split = part cash, part Juice (the statement gives no breakdown per order). */
    customerPaid: "Cash" | "Juice" | "Split"
    cod: number
  }[]
  prepaidOrderNumbers: string[]
  grossCod: number
  codFee: number
  invoiceDeduction: number
  net: number
}

export type SettlementLine = {
  orderNumber: string
  orderId: string | null
  displayId: number | null
  customerPaid: "Cash" | "Juice" | "Split"
  cod: number
  methodFrom: string | null
  methodTo: string | null
  markPaid: boolean
  note: string | null
  /** The order already carries this statement and is paid: nothing to write. */
  applied: boolean
}

/** A prepaid / no-cash order from the statement's note: delivery fee only. */
export type PrepaidLine = {
  orderNumber: string
  orderId: string | null
  displayId: number | null
  note: string | null
  /** Nothing to write: it carries this statement, or another one (kept). */
  applied: boolean
}

export type SettlementPlan = {
  /** Every matched line, cash and prepaid, is applied (re-upload writes nothing). */
  alreadyApplied: boolean
  lines: SettlementLine[]
  /** Cash lines no order carries. */
  notFound: string[]
  prepaid: string[]
  prepaidLines: PrepaidLine[]
}

/** What each order of a statement stores (metadata.rapido_settlement). */
export type SettlementSummary = {
  no: string
  date: string
  via: "bank" | "cash"
  ref: string | null
  grossCod: number
  codFee: number
  invoiceDeduction: number
  net: number
  /** This order's own COD in the statement (0 for a prepaid order). */
  cod: number
  /** A prepaid order: only the delivery fee was settled. */
  prepaid?: true
}

const NEVER_CHANGED = new Set(["Card", "Other"])

function settlementNo(meta: Record<string, unknown>): string | null {
  const s = meta.rapido_settlement
  if (s && typeof s === "object" && typeof (s as { no?: unknown }).no === "string") {
    return (s as { no: string }).no
  }
  return null
}

export function planSettlement(
  statement: RapidoStatement,
  orders: OrderSnapshot[],
): SettlementPlan {
  const byNumber = new Map<string, OrderSnapshot[]>()
  for (const o of orders) {
    const n = pickRapidoNumber(o.metadata)
    if (!n) continue
    byNumber.set(n, [...(byNumber.get(n) ?? []), o])
  }

  const target = statement.via === "cash" ? "Cash" : BANK_METHOD
  const notFound: string[] = []

  const lines = statement.lines.map((line): SettlementLine => {
    const base: SettlementLine = {
      orderNumber: line.orderNumber,
      orderId: null,
      displayId: null,
      customerPaid: line.customerPaid,
      cod: line.cod,
      methodFrom: null,
      methodTo: null,
      markPaid: false,
      note: null,
      applied: false,
    }
    const matches = byNumber.get(line.orderNumber) ?? []
    if (matches.length === 0) {
      notFound.push(line.orderNumber)
      return { ...base, note: "not linked to a Doll Up order" }
    }
    if (matches.length > 1) {
      const ids = matches.map((m) => `#${m.displayId ?? "?"}`).join(", ")
      return { ...base, note: `carried by ${matches.length} orders (${ids}): keep it on one` }
    }

    const o = matches[0]
    const method =
      typeof o.metadata.payment_method === "string" && o.metadata.payment_method !== ""
        ? o.metadata.payment_method
        : null
    let methodTo: string | null = null
    let note: string | null = null

    if (!paymentRuleApplies(o.ruleDate)) {
      note = "before 2 Nov: payment method kept"
    } else if (method && NEVER_CHANGED.has(method)) {
      note = `${method}: payment method kept`
    } else if (statement.via === "bank" ? !isBankMethod(method) : method !== "Cash") {
      methodTo = target
    }

    const markPaid = o.metadata.sale_type !== "paid"
    return {
      ...base,
      orderId: o.id,
      displayId: o.displayId,
      methodFrom: method,
      methodTo,
      markPaid,
      note,
      // A failed payment leaves the statement recorded but the order unpaid:
      // not applied, so a re-upload retries the payment.
      applied: settlementNo(o.metadata) === statement.statementNo && !markPaid,
    }
  })

  const prepaidLines = [...new Set(statement.prepaidOrderNumbers)].map(
    (orderNumber): PrepaidLine => {
      const base: PrepaidLine = { orderNumber, orderId: null, displayId: null, note: null, applied: false }
      const matches = byNumber.get(orderNumber) ?? []
      if (matches.length === 0) return { ...base, note: "not linked to a Doll Up order" }
      if (matches.length > 1) {
        const ids = matches.map((m) => `#${m.displayId ?? "?"}`).join(", ")
        return { ...base, note: `carried by ${matches.length} orders (${ids}): keep it on one` }
      }
      const o = matches[0]
      const recorded = settlementNo(o.metadata)
      return {
        ...base,
        orderId: o.id,
        displayId: o.displayId,
        note: recorded && recorded !== statement.statementNo ? `already in ${recorded}: kept` : null,
        applied: recorded !== null,
      }
    },
  )

  const matched = [...lines, ...prepaidLines].filter((l) => l.orderId)
  return {
    alreadyApplied: matched.length > 0 && matched.every((l) => l.applied),
    lines,
    notFound,
    prepaid: [...statement.prepaidOrderNumbers],
    prepaidLines,
  }
}

/** Some matched order, cash or prepaid, still has something to write. */
export function hasPendingWrites(plan: SettlementPlan): boolean {
  return [...plan.lines, ...plan.prepaidLines].some((l) => l.orderId && !l.applied)
}

function summaryOf(statement: RapidoStatement, cod: number): SettlementSummary {
  return {
    no: statement.statementNo,
    date: statement.settlementDate,
    via: statement.via,
    ref: statement.reference,
    grossCod: statement.grossCod,
    codFee: statement.codFee,
    invoiceDeduction: statement.invoiceDeduction,
    net: statement.net,
    cod,
  }
}

/** The metadata patch for one matched line (payment handled separately). */
export function settlementPatch(
  statement: RapidoStatement,
  line: SettlementLine,
): Record<string, unknown> {
  const summary = summaryOf(statement, line.cod)
  const patch: Record<string, unknown> = {
    rapido_settlement: summary,
    rapido_customer_paid: line.customerPaid,
  }
  if (line.methodTo) patch.payment_method = line.methodTo
  return patch
}

/** The metadata patch for a prepaid order: the settlement only, fee only. */
export function prepaidPatch(statement: RapidoStatement): Record<string, unknown> {
  return { rapido_settlement: { ...summaryOf(statement, 0), prepaid: true } }
}

// ---------------------------------------------------------------- validation

const DAY = /^\d{4}-\d{2}-\d{2}$/
const RPD = /^RPD-\d{4}-\d+$/

function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v)
}

export function validateStatement(input: unknown): RapidoStatement | { error: string } {
  if (!input || typeof input !== "object") return { error: "statement is missing" }
  const s = input as Record<string, unknown>

  if (typeof s.statementNo !== "string" || !/^STM-[A-Z0-9]+$/i.test(s.statementNo)) {
    return { error: "statement no. must look like STM-XXXXXXXX" }
  }
  for (const key of ["settlementDate", "coveredFrom", "coveredTo"] as const) {
    if (typeof s[key] !== "string" || !DAY.test(s[key] as string)) {
      return { error: `${key} must be a date (yyyy-mm-dd)` }
    }
  }
  if (s.via !== "bank" && s.via !== "cash") return { error: "via must be bank or cash" }
  if (s.reference !== null && typeof s.reference !== "string") {
    return { error: "reference must be text or null" }
  }
  if (!Array.isArray(s.lines) || s.lines.length > 500) {
    return { error: "lines must be a list" }
  }
  const lines: RapidoStatement["lines"] = []
  for (const raw of s.lines) {
    const l = (raw ?? {}) as Record<string, unknown>
    if (typeof l.orderNumber !== "string" || !RPD.test(l.orderNumber)) {
      return { error: "each line needs an RPD number" }
    }
    if (typeof l.date !== "string" || !DAY.test(l.date)) {
      return { error: `line ${l.orderNumber}: date must be yyyy-mm-dd` }
    }
    if (l.customerPaid !== "Cash" && l.customerPaid !== "Juice" && l.customerPaid !== "Split") {
      return { error: `line ${l.orderNumber}: customer paid must be Cash, Juice or Split` }
    }
    if (!isNum(l.cod) || l.cod < 0) {
      return { error: `line ${l.orderNumber}: COD must be a positive amount` }
    }
    lines.push({
      orderNumber: l.orderNumber,
      date: l.date,
      customerPaid: l.customerPaid,
      cod: l.cod,
    })
  }
  if (
    !Array.isArray(s.prepaidOrderNumbers) ||
    !s.prepaidOrderNumbers.every((n) => typeof n === "string" && RPD.test(n))
  ) {
    return { error: "prepaid orders must be a list of RPD numbers" }
  }
  const cashNumbers = new Set(lines.map((l) => l.orderNumber))
  const both = (s.prepaidOrderNumbers as string[]).find((n) => cashNumbers.has(n))
  if (both) return { error: `${both} is both a COD line and a prepaid order` }
  for (const key of ["grossCod", "codFee", "invoiceDeduction", "net"] as const) {
    if (!isNum(s[key])) return { error: `${key} must be a number` }
  }

  return {
    statementNo: s.statementNo,
    settlementDate: s.settlementDate as string,
    coveredFrom: s.coveredFrom as string,
    coveredTo: s.coveredTo as string,
    via: s.via,
    reference: s.reference as string | null,
    lines,
    prepaidOrderNumbers: [...(s.prepaidOrderNumbers as string[])],
    grossCod: s.grossCod as number,
    codFee: s.codFee as number,
    invoiceDeduction: s.invoiceDeduction as number,
    net: s.net as number,
  }
}

// ------------------------------------------------------------------- history

export type SettlementHistoryRow = Omit<SettlementSummary, "cod"> & {
  orders: {
    id: string
    displayId: number | null
    orderNumber: string
    cod: number
    prepaid: boolean
  }[]
}

export function groupSettlements(
  rows: { id: string; display_id?: number | null; metadata?: Record<string, unknown> | null }[],
): SettlementHistoryRow[] {
  const groups = new Map<string, SettlementHistoryRow>()
  for (const r of rows) {
    const meta = r.metadata ?? {}
    const s = meta.rapido_settlement as Partial<SettlementSummary> | undefined
    if (!s || typeof s !== "object" || typeof s.no !== "string") continue
    let g = groups.get(s.no)
    if (!g) {
      g = {
        no: s.no,
        date: typeof s.date === "string" ? s.date : "",
        via: s.via === "cash" ? "cash" : "bank",
        ref: typeof s.ref === "string" ? s.ref : null,
        grossCod: Number(s.grossCod ?? 0),
        codFee: Number(s.codFee ?? 0),
        invoiceDeduction: Number(s.invoiceDeduction ?? 0),
        net: Number(s.net ?? 0),
        orders: [],
      }
      groups.set(s.no, g)
    }
    g.orders.push({
      id: r.id,
      displayId: typeof r.display_id === "number" ? r.display_id : null,
      orderNumber: pickRapidoNumber(meta) ?? "",
      cod: Number(s.cod ?? 0),
      prepaid: s.prepaid === true,
    })
  }
  return [...groups.values()].sort(
    (a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no),
  )
}
