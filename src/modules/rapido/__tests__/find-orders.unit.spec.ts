import { isDeliveredSnapshot, pickRapidoNumber } from "../find-orders"

describe("pickRapidoNumber", () => {
  it("returns the RPD number", () => {
    expect(pickRapidoNumber({ rapido_order_number: "RPD-2026-012615" })).toBe(
      "RPD-2026-012615",
    )
  })
  it("trims spaces", () => {
    expect(pickRapidoNumber({ rapido_order_number: " RPD-2026-1 " })).toBe(
      "RPD-2026-1",
    )
  })
  it.each([
    ["empty", { rapido_order_number: "" }],
    ["missing", {}],
    ["a number", { rapido_order_number: 12615 }],
  ])("is null when %s", (_label, meta) => {
    expect(pickRapidoNumber(meta as Record<string, unknown>)).toBeNull()
  })
})

describe("isDeliveredSnapshot", () => {
  const at = "2026-11-28T10:00:00.000Z"

  it("no fulfillment, no flag: not delivered", () => {
    expect(isDeliveredSnapshot([], {})).toBe(false)
  })
  it("a live fulfillment with delivered_at: delivered", () => {
    expect(isDeliveredSnapshot([{ delivered_at: at }], {})).toBe(true)
  })
  it("a canceled fulfillment doesn't count", () => {
    expect(
      isDeliveredSnapshot([{ delivered_at: at, canceled_at: at }], {
        dm_status: "ready",
      }),
    ).toBe(false)
  })
  it("dm_delivered (manual-only order): delivered", () => {
    expect(isDeliveredSnapshot([], { dm_delivered: true })).toBe(true)
  })
  it("a live fulfillment + dm_status ready: delivered (admin's Mark delivered)", () => {
    expect(isDeliveredSnapshot([{}], { dm_status: "ready" })).toBe(true)
  })
  it("a live fulfillment still in preparation: not delivered", () => {
    expect(isDeliveredSnapshot([{}], { dm_status: "preparation" })).toBe(false)
  })
  it("dm_status ready without a fulfillment: not delivered", () => {
    expect(isDeliveredSnapshot([], { dm_status: "ready" })).toBe(false)
  })
})
