import type { OrderSnapshot } from "../sync-plan"
import {
  groupSettlements,
  hasPendingWrites,
  planSettlement,
  prepaidPatch,
  settlementPatch,
  validateStatement,
  type RapidoStatement,
} from "../settlement-plan"

function statement(over: Partial<RapidoStatement> = {}): RapidoStatement {
  return {
    statementNo: "STM-CFD5292D",
    settlementDate: "2026-11-20",
    coveredFrom: "2026-11-19",
    coveredTo: "2026-11-19",
    via: "bank",
    reference: "FT263249V3JG",
    lines: [
      {
        orderNumber: "RPD-2026-010472",
        date: "2026-11-19",
        customerPaid: "Cash",
        cod: 2150,
      },
    ],
    prepaidOrderNumbers: ["RPD-2026-010473"],
    grossCod: 2150,
    codFee: 21.5,
    invoiceDeduction: 280,
    net: 1848.5,
    ...over,
  }
}

function order(
  meta: Record<string, unknown>,
  over: Partial<OrderSnapshot> = {},
): OrderSnapshot {
  const merged = {
    id: "order_1",
    displayId: 1201,
    createdAt: "2026-11-18T10:00:00.000Z",
    metadata: { rapido_order_number: "RPD-2026-010472", ...meta },
    delivered: true,
    ...over,
  }
  return { ...merged, ruleDate: "ruleDate" in over ? (over.ruleDate as string | null) : merged.createdAt }
}

describe("planSettlement", () => {
  it("bank statement, order on the staff-default Cash: → Juice / Bank Transfer", () => {
    const plan = planSettlement(statement(), [
      order({ payment_method: "Cash", sale_type: "paid" }),
    ])
    expect(plan.lines[0]).toEqual({
      orderNumber: "RPD-2026-010472",
      orderId: "order_1",
      displayId: 1201,
      customerPaid: "Cash",
      cod: 2150,
      methodFrom: "Cash",
      methodTo: "Juice / Bank Transfer",
      markPaid: false,
      note: null,
      applied: false,
    })
  })

  it("an edited order whose original is from before 2 Nov: method kept, with a note", () => {
    const plan = planSettlement(statement(), [
      order(
        { payment_method: "Cash", sale_type: "paid" },
        { createdAt: "2026-11-05T10:00:00.000Z", ruleDate: "2026-09-20T10:00:00.000Z" },
      ),
    ])
    expect(plan.lines[0].methodTo).toBeNull()
    expect(plan.lines[0].note).toBe("before 2 Nov: payment method kept")
  })

  it("applied per line: one of two orders already carries the statement → not 'already applied'", () => {
    const s = statement({
      lines: [
        { orderNumber: "RPD-2026-010472", date: "2026-11-19", customerPaid: "Cash", cod: 1000 },
        { orderNumber: "RPD-2026-010480", date: "2026-11-19", customerPaid: "Cash", cod: 1150 },
      ],
    })
    const plan = planSettlement(s, [
      order({ sale_type: "paid", rapido_settlement: { no: "STM-CFD5292D" } }),
      order(
        { rapido_order_number: "RPD-2026-010480", sale_type: "paid" },
        { id: "order_2", displayId: 1202 },
      ),
    ])
    expect(plan.alreadyApplied).toBe(false)
    expect(plan.lines.map((l) => l.applied)).toEqual([true, false])
  })

  it("carries the statement but its payment failed (still unpaid): not applied, payment retried", () => {
    const plan = planSettlement(statement(), [
      order({ sale_type: "unpaid", rapido_settlement: { no: "STM-CFD5292D" } }),
    ])
    expect(plan.alreadyApplied).toBe(false)
    expect(plan.lines[0]).toMatchObject({ applied: false, markPaid: true })
  })

  it("every line not found: not 'already applied'", () => {
    const plan = planSettlement(statement(), [])
    expect(plan.alreadyApplied).toBe(false)
  })

  it("cash statement, order on Juice / Bank Transfer: → Cash", () => {
    const plan = planSettlement(statement({ via: "cash", reference: null }), [
      order({ payment_method: "Juice / Bank Transfer", sale_type: "paid" }),
    ])
    expect(plan.lines[0].methodTo).toBe("Cash")
  })

  it.each([
    ["bank", "Juice / Bank Transfer"],
    ["bank", "MCB Juice"],
    ["cash", "Cash"],
  ] as const)("%s statement, method already right (%s): no change", (via, method) => {
    const plan = planSettlement(statement({ via }), [
      order({ payment_method: method, sale_type: "paid" }),
    ])
    expect(plan.lines[0].methodTo).toBeNull()
  })

  it("order created before 2 Nov: method kept, with a note", () => {
    const plan = planSettlement(statement(), [
      order(
        { payment_method: "Cash", sale_type: "paid" },
        { createdAt: "2026-10-20T10:00:00.000Z" },
      ),
    ])
    expect(plan.lines[0].methodTo).toBeNull()
    expect(plan.lines[0].note).toBe("before 2 Nov: payment method kept")
  })

  it.each(["Card", "Other"])("%s is never changed", (method) => {
    const plan = planSettlement(statement(), [
      order({ payment_method: method, sale_type: "paid" }),
    ])
    expect(plan.lines[0].methodTo).toBeNull()
    expect(plan.lines[0].note).toBe(`${method}: payment method kept`)
  })

  it("an unpaid order gets marked paid", () => {
    const plan = planSettlement(statement(), [order({ sale_type: "unpaid" })])
    expect(plan.lines[0].markPaid).toBe(true)
    expect(plan.lines[0].methodTo).toBe("Juice / Bank Transfer")
  })

  it("an RPD number no order carries: listed as not found, the others still planned", () => {
    const plan = planSettlement(
      statement({
        lines: [
          { orderNumber: "RPD-2026-099999", date: "2026-11-19", customerPaid: "Juice", cod: 100 },
          { orderNumber: "RPD-2026-010472", date: "2026-11-19", customerPaid: "Cash", cod: 2050 },
        ],
      }),
      [order({ payment_method: "Cash", sale_type: "paid" })],
    )
    expect(plan.notFound).toEqual(["RPD-2026-099999"])
    expect(plan.lines[0]).toMatchObject({
      orderNumber: "RPD-2026-099999",
      orderId: null,
      methodTo: null,
      markPaid: false,
      note: "not linked to a Doll Up order",
    })
    expect(plan.lines[1]).toMatchObject({
      orderId: "order_1",
      methodTo: "Juice / Bank Transfer",
    })
  })

  it("two orders carrying the same RPD number: not matched, with a note", () => {
    const plan = planSettlement(statement(), [
      order({ sale_type: "paid" }),
      order({ sale_type: "paid" }, { id: "order_2", displayId: 1202 }),
    ])
    expect(plan.lines[0].orderId).toBeNull()
    expect(plan.lines[0].note).toBe(
      "carried by 2 orders (#1201, #1202): keep it on one",
    )
    expect(plan.notFound).toEqual([])
  })

  it("an order already carrying this statement: already applied", () => {
    const plan = planSettlement(statement(), [
      order({
        sale_type: "paid",
        rapido_settlement: { no: "STM-CFD5292D", via: "bank" },
      }),
    ])
    expect(plan.alreadyApplied).toBe(true)
  })

  it("an order carrying another statement isn't 'already applied'", () => {
    const plan = planSettlement(statement(), [
      order({ sale_type: "paid", rapido_settlement: { no: "STM-OTHER" } }),
    ])
    expect(plan.alreadyApplied).toBe(false)
  })

  it("prepaid orders from the note are copied, never planned as lines", () => {
    const plan = planSettlement(statement(), [
      order({ sale_type: "paid" }),
      order(
        { rapido_order_number: "RPD-2026-010473", payment_method: "Juice / Bank Transfer" },
        { id: "order_p" },
      ),
    ])
    expect(plan.prepaid).toEqual(["RPD-2026-010473"])
    expect(plan.lines.map((l) => l.orderNumber)).toEqual(["RPD-2026-010472"])
  })
})

describe("planSettlement: prepaid orders", () => {
  const prepaidOrder = (meta: Record<string, unknown> = {}, over: Partial<OrderSnapshot> = {}) =>
    order(
      { rapido_order_number: "RPD-2026-010473", payment_method: "Juice / Bank Transfer", ...meta },
      { id: "order_p", displayId: 1195, ...over },
    )
  const applied = () =>
    order({ sale_type: "paid", rapido_settlement: { no: "STM-CFD5292D", via: "bank" } })

  it("a prepaid order from the note is planned as a fee-only line to record", () => {
    const plan = planSettlement(statement(), [order({ sale_type: "paid" }), prepaidOrder()])
    expect(plan.prepaidLines).toEqual([
      { orderNumber: "RPD-2026-010473", orderId: "order_p", displayId: 1195, note: null, applied: false },
    ])
  })

  it("a prepaid order already carrying this statement: applied", () => {
    const plan = planSettlement(statement(), [
      applied(),
      prepaidOrder({ rapido_settlement: { no: "STM-CFD5292D", prepaid: true } }),
    ])
    expect(plan.prepaidLines[0]).toMatchObject({ applied: true, note: null })
    expect(plan.alreadyApplied).toBe(true)
  })

  it("a prepaid order carrying another statement: kept, nothing to write, with a note", () => {
    const plan = planSettlement(statement(), [
      applied(),
      prepaidOrder({ rapido_settlement: { no: "STM-OTHER", cod: 900 } }),
    ])
    expect(plan.prepaidLines[0]).toMatchObject({
      orderId: "order_p",
      applied: true,
      note: "already in STM-OTHER: kept",
    })
  })

  it("the cash order applied but the prepaid one not yet: not 'already applied' (the 20 Nov re-upload)", () => {
    const plan = planSettlement(statement(), [applied(), prepaidOrder()])
    expect(plan.alreadyApplied).toBe(false)
    expect(hasPendingWrites(plan)).toBe(true)
  })

  it("a prepaid number no order carries: not found, with a note, and not in notFound", () => {
    const plan = planSettlement(statement(), [order({ sale_type: "paid" })])
    expect(plan.prepaidLines).toEqual([
      {
        orderNumber: "RPD-2026-010473",
        orderId: null,
        displayId: null,
        note: "not linked to a Doll Up order",
        applied: false,
      },
    ])
    expect(plan.notFound).toEqual([])
  })

  it("a prepaid number on two orders: not matched, with a note", () => {
    const plan = planSettlement(statement(), [
      prepaidOrder(),
      prepaidOrder({}, { id: "order_q", displayId: 1196 }),
    ])
    expect(plan.prepaidLines[0].orderId).toBeNull()
    expect(plan.prepaidLines[0].note).toBe("carried by 2 orders (#1195, #1196): keep it on one")
  })

  it("a prepaid number listed twice is planned once", () => {
    const plan = planSettlement(
      statement({ prepaidOrderNumbers: ["RPD-2026-010473", "RPD-2026-010473"] }),
      [prepaidOrder()],
    )
    expect(plan.prepaidLines).toHaveLength(1)
  })
})

describe("hasPendingWrites", () => {
  it("false when every matched line is applied and nothing matched is pending", () => {
    const plan = planSettlement(statement({ prepaidOrderNumbers: [] }), [
      order({ sale_type: "paid", rapido_settlement: { no: "STM-CFD5292D" } }),
    ])
    expect(hasPendingWrites(plan)).toBe(false)
  })

  it("false when nothing is matched at all", () => {
    expect(hasPendingWrites(planSettlement(statement(), []))).toBe(false)
  })

  it("true for a pending cash line", () => {
    expect(hasPendingWrites(planSettlement(statement(), [order({ sale_type: "paid" })]))).toBe(true)
  })
})

describe("prepaidPatch", () => {
  it("records the settlement as fee only: cod 0, prepaid, no payment or method keys", () => {
    expect(prepaidPatch(statement())).toEqual({
      rapido_settlement: {
        no: "STM-CFD5292D",
        date: "2026-11-20",
        via: "bank",
        ref: "FT263249V3JG",
        grossCod: 2150,
        codFee: 21.5,
        invoiceDeduction: 280,
        net: 1848.5,
        cod: 0,
        prepaid: true,
      },
    })
  })
})

describe("settlementPatch", () => {
  it("records the settlement summary, the order's own COD and how the customer paid", () => {
    const s = statement()
    const plan = planSettlement(s, [order({ payment_method: "Cash", sale_type: "paid" })])
    expect(settlementPatch(s, plan.lines[0])).toEqual({
      rapido_settlement: {
        no: "STM-CFD5292D",
        date: "2026-11-20",
        via: "bank",
        ref: "FT263249V3JG",
        grossCod: 2150,
        codFee: 21.5,
        invoiceDeduction: 280,
        net: 1848.5,
        cod: 2150,
      },
      rapido_customer_paid: "Cash",
      payment_method: "Juice / Bank Transfer",
    })
  })

  it("leaves payment_method out when it doesn't change", () => {
    const s = statement()
    const plan = planSettlement(s, [
      order({ payment_method: "Juice / Bank Transfer", sale_type: "paid" }),
    ])
    expect(settlementPatch(s, plan.lines[0])).not.toHaveProperty("payment_method")
  })
})

describe("validateStatement", () => {
  it("accepts a well-formed statement", () => {
    expect(validateStatement(statement())).toEqual(statement())
  })

  it("accepts an order paid part cash, part Juice (Split)", () => {
    const s = { ...statement(), lines: [{ ...statement().lines[0], customerPaid: "Split" as const }] }
    expect(validateStatement(s)).toEqual(s)
  })

  it.each([
    ["no statement no", { statementNo: "" }],
    ["a bad via", { via: "cheque" }],
    ["a bad date", { settlementDate: "20 Nov 2026" }],
    ["lines not a list", { lines: "x" }],
    ["a line with a bad RPD number", { lines: [{ orderNumber: "X", date: "2026-11-19", customerPaid: "Cash", cod: 1 }] }],
    ["a line with a negative COD", { lines: [{ orderNumber: "RPD-2026-1", date: "2026-11-19", customerPaid: "Cash", cod: -1 }] }],
    ["a line paid by card", { lines: [{ orderNumber: "RPD-2026-1", date: "2026-11-19", customerPaid: "Card", cod: 1 }] }],
    ["a non-number total", { net: "1848.5" }],
    ["prepaid not a list", { prepaidOrderNumbers: null }],
    ["an order both a cash line and prepaid", { prepaidOrderNumbers: ["RPD-2026-010472"] }],
  ])("rejects %s", (_label, over) => {
    const result = validateStatement({ ...statement(), ...over })
    expect(result).toHaveProperty("error")
  })

  it("rejects something that isn't an object", () => {
    expect(validateStatement(null)).toEqual({ error: "statement is missing" })
  })
})

describe("groupSettlements", () => {
  it("groups orders by statement, newest first", () => {
    const sum = (no: string, date: string, cod: number) => ({
      no,
      date,
      via: "bank",
      ref: "FT1",
      grossCod: 3000,
      codFee: 30,
      invoiceDeduction: 280,
      net: 2690,
      cod,
    })
    const rows = [
      { id: "o1", display_id: 1, metadata: { rapido_order_number: "RPD-1", rapido_settlement: sum("STM-A", "2026-11-09", 1000) } },
      { id: "o2", display_id: 2, metadata: { rapido_order_number: "RPD-2", rapido_settlement: sum("STM-B", "2026-11-20", 3000) } },
      { id: "o3", display_id: 3, metadata: { rapido_order_number: "RPD-3", rapido_settlement: sum("STM-A", "2026-11-09", 2000) } },
      { id: "o4", display_id: 4, metadata: { rapido_order_number: "RPD-4" } },
      { id: "o5", display_id: 5, metadata: { rapido_order_number: "RPD-5", rapido_settlement: { ...sum("STM-A", "2026-11-09", 0), prepaid: true } } },
    ]
    const groups = groupSettlements(rows)
    expect(groups.map((g) => g.no)).toEqual(["STM-B", "STM-A"])
    expect(groups[1]).toEqual({
      no: "STM-A",
      date: "2026-11-09",
      via: "bank",
      ref: "FT1",
      grossCod: 3000,
      codFee: 30,
      invoiceDeduction: 280,
      net: 2690,
      orders: [
        { id: "o1", displayId: 1, orderNumber: "RPD-1", cod: 1000, prepaid: false },
        { id: "o3", displayId: 3, orderNumber: "RPD-3", cod: 2000, prepaid: false },
        { id: "o5", displayId: 5, orderNumber: "RPD-5", cod: 0, prepaid: true },
      ],
    })
  })
})
