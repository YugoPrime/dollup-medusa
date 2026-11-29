// Lazy: jest.mock is hoisted above the consts, so the factories must not read them eagerly.
jest.mock("../find-orders", () => ({
  ...jest.requireActual("../find-orders"),
  loadOrderSnapshots: (...args: unknown[]) => mockLoad(...args),
}))
jest.mock("../apply-sync", () => ({
  payCodAmount: (...args: unknown[]) => mockPay(...args),
}))

import { applySettlement } from "../apply-settlement"
import { planSettlement, prepaidPatch, type RapidoStatement } from "../settlement-plan"
import type { OrderSnapshot } from "../sync-plan"

const mockLoad = jest.fn()
const mockPay = jest.fn()

const statement: RapidoStatement = {
  statementNo: "STM-CFD5292D",
  settlementDate: "2026-11-20",
  coveredFrom: "2026-11-19",
  coveredTo: "2026-11-19",
  via: "bank",
  reference: "FT263249V3JG",
  lines: [{ orderNumber: "RPD-2026-010472", date: "2026-11-19", customerPaid: "Cash", cod: 2150 }],
  prepaidOrderNumbers: ["RPD-2026-010473"],
  grossCod: 2150,
  codFee: 21.5,
  invoiceDeduction: 280,
  net: 1848.5,
}

function snapshot(id: string, displayId: number, meta: Record<string, unknown>): OrderSnapshot {
  return {
    id,
    displayId,
    createdAt: "2026-11-18T10:00:00.000Z",
    ruleDate: "2026-11-18T10:00:00.000Z",
    metadata: meta,
    delivered: true,
  }
}

const cashApplied = () =>
  snapshot("order_c", 1194, {
    rapido_order_number: "RPD-2026-010472",
    sale_type: "paid",
    payment_method: "Juice / Bank Transfer",
    rapido_settlement: { no: "STM-CFD5292D", via: "bank" },
  })
const prepaid = (meta: Record<string, unknown> = {}) =>
  snapshot("order_p", 1195, {
    rapido_order_number: "RPD-2026-010473",
    payment_method: "Juice / Bank Transfer",
    ...meta,
  })

function fakeScope() {
  const updateOrders = jest.fn().mockResolvedValue(undefined)
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
  const scope = {
    resolve: (key: string) => (key === "logger" ? logger : { updateOrders }),
  } as never
  return { scope, updateOrders }
}

beforeEach(() => {
  mockLoad.mockReset()
  mockPay.mockReset()
})

describe("applySettlement: prepaid orders", () => {
  it("re-upload after the cash order: records only the prepaid order, fee only, never pays it", async () => {
    const orders = [cashApplied(), prepaid()]
    mockLoad.mockImplementation(async (_scope: unknown, { ids }: { ids: string[] }) =>
      orders.filter((o) => ids.includes(o.id)),
    )
    const { scope, updateOrders } = fakeScope()

    const result = await applySettlement(scope, statement, planSettlement(statement, orders))

    expect(result).toEqual({ applied: 1, errors: [] })
    expect(updateOrders).toHaveBeenCalledTimes(1)
    expect(updateOrders).toHaveBeenCalledWith("order_p", { metadata: prepaidPatch(statement) })
    expect(mockPay).not.toHaveBeenCalled()
  })

  it("re-reads inside the lock: a prepaid order recorded meanwhile is skipped", async () => {
    const planned = planSettlement(statement, [cashApplied(), prepaid()])
    mockLoad.mockResolvedValue([prepaid({ rapido_settlement: { no: "STM-CFD5292D", prepaid: true } })])
    const { scope, updateOrders } = fakeScope()

    const result = await applySettlement(scope, statement, planned)

    expect(result).toEqual({ applied: 0, errors: [] })
    expect(updateOrders).not.toHaveBeenCalled()
  })

  it("a prepaid order canceled meanwhile: an error, nothing written", async () => {
    const planned = planSettlement(statement, [cashApplied(), prepaid()])
    mockLoad.mockResolvedValue([])
    const { scope, updateOrders } = fakeScope()

    const result = await applySettlement(scope, statement, planned)

    expect(result).toEqual({ applied: 0, errors: ["RPD-2026-010473: order not found or canceled"] })
    expect(updateOrders).not.toHaveBeenCalled()
  })
})
