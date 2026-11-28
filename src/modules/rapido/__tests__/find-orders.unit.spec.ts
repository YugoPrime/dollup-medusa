import { isDeliveredSnapshot, pickRapidoNumber, resolveRuleDates } from "../find-orders"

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

describe("resolveRuleDates", () => {
  const rows = [
    { id: "orig", created_at: "2026-09-20T10:00:00.000Z", metadata: {} },
    { id: "edit1", created_at: "2026-11-01T10:00:00.000Z", metadata: { replaces_order_id: "orig" } },
    { id: "edit2", created_at: "2026-11-05T10:00:00.000Z", metadata: { replaces_order_id: "edit1" } },
    { id: "plain", created_at: "2026-11-10T10:00:00.000Z", metadata: {} },
    { id: "lost", created_at: "2026-11-12T10:00:00.000Z", metadata: { replaces_order_id: "gone" } },
    { id: "loopA", created_at: "2026-11-13T10:00:00.000Z", metadata: { replaces_order_id: "loopB" } },
    { id: "loopB", created_at: "2026-11-14T10:00:00.000Z", metadata: { replaces_order_id: "loopA" } },
  ]
  const dates = resolveRuleDates(rows)

  it("an order that replaces nothing: its own creation date", () => {
    expect(dates.get("plain")).toBe("2026-11-10T10:00:00.000Z")
  })
  it("a heavy edit: the root original's creation date, through the whole chain", () => {
    expect(dates.get("edit1")).toBe("2026-09-20T10:00:00.000Z")
    expect(dates.get("edit2")).toBe("2026-09-20T10:00:00.000Z")
  })
  it("an original that can't be found: null (payment method kept)", () => {
    expect(dates.get("lost")).toBeNull()
  })
  it("a loop in the chain: null, never hangs", () => {
    expect(dates.get("loopA")).toBeNull()
  })
})
