import { amountToPay, pendingFromSummary } from "../payment-amount"

describe("pendingFromSummary", () => {
  it("reads the raw value Medusa stores", () => {
    expect(pendingFromSummary({ raw_pending_difference: { value: "1250", precision: 20 }, pending_difference: 1250 })).toBe(1250)
  })
  it("falls back to pending_difference (number or BigNumber-like)", () => {
    expect(pendingFromSummary({ pending_difference: 800 })).toBe(800)
    expect(pendingFromSummary({ pending_difference: { valueOf: () => 640 } })).toBe(640)
  })
  it("an overpaid order has a negative pending amount", () => {
    expect(pendingFromSummary({ raw_pending_difference: { value: "-1310" } })).toBe(-1310)
  })
  it.each([undefined, null, {}, { pending_difference: "abc" }])("unknown → null (%p)", (s) => {
    expect(pendingFromSummary(s as never)).toBeNull()
  })
})

describe("amountToPay", () => {
  it("pays the COD when it is what's outstanding", () => {
    expect(amountToPay(800, 800)).toBe(800)
  })
  it("never more than what's outstanding (deposit or partial payment already captured)", () => {
    expect(amountToPay(1300, 800)).toBe(800)
  })
  it("nothing when the order is already fully paid in Medusa", () => {
    expect(amountToPay(800, 0)).toBe(0)
    expect(amountToPay(800, -1310)).toBe(0)
  })
  it("null when the outstanding amount can't be read (left for a human)", () => {
    expect(amountToPay(800, null)).toBeNull()
  })
})
