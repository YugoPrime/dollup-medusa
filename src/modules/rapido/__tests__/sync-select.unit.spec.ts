import type { OrderSnapshot } from "../sync-plan"
import { findDuplicateNumbers, selectSyncOrders, sweepSince } from "../sync-select"

function snap(
  id: string,
  createdAt: string,
  metadata: Record<string, unknown>,
): OrderSnapshot {
  return { id, displayId: 1, createdAt, ruleDate: createdAt, metadata, delivered: false }
}

const N = "RPD-2026-010000"

describe("selectSyncOrders", () => {
  it("skips orders without an RPD number", () => {
    const picked = selectSyncOrders(
      [snap("a", "2026-11-10T08:00:00Z", {})],
      { since: "2026-11-02", onlyOpen: false },
    )
    expect(picked).toEqual([])
  })

  it("uses the send date, not the creation date", () => {
    const picked = selectSyncOrders(
      [
        // made in Aug, sent 29 Nov: in
        snap("pre", "2026-08-31T08:00:00Z", {
          rapido_order_number: N,
          rapido_dispatched_at: "2026-11-29T06:00:00Z",
        }),
        // made 3 Nov, sent 1 Nov? impossible, but the send date wins: out
        snap("old", "2026-11-03T08:00:00Z", {
          rapido_order_number: N,
          rapido_dispatched_at: "2026-10-20T06:00:00Z",
        }),
        // no send date: creation date decides
        snap("nodate", "2026-11-05T08:00:00Z", { rapido_order_number: N }),
      ],
      { since: "2026-11-02", onlyOpen: false },
    )
    expect(picked.map((s) => s.id)).toEqual(["pre", "nodate"])
  })

  it("the day starts at midnight Mauritius time", () => {
    const picked = selectSyncOrders(
      [
        snap("late1nov", "2026-11-01T19:59:00Z", { rapido_order_number: N }),
        snap("early2nov", "2026-11-01T20:01:00Z", { rapido_order_number: N }),
      ],
      { since: "2026-11-02", onlyOpen: false },
    )
    expect(picked.map((s) => s.id)).toEqual(["early2nov"])
  })

  it("orders linked by hand (rapido_manual) are always in", () => {
    const picked = selectSyncOrders(
      [
        snap("923", "2026-08-31T08:00:00Z", {
          rapido_order_number: "RPD-2026-012615",
          rapido_manual: true,
        }),
      ],
      { since: "2026-11-02", onlyOpen: true },
    )
    expect(picked.map((s) => s.id)).toEqual(["923"])
  })

  it("onlyOpen skips orders whose DELIVERED was processed, returned and cancelled ones", () => {
    const picked = selectSyncOrders(
      [
        snap("done", "2026-11-10T08:00:00Z", {
          rapido_order_number: N,
          rapido_status: "DELIVERED",
          rapido_delivered_at: "2026-11-11T08:00:00Z",
        }),
        snap("returned", "2026-11-10T08:00:00Z", {
          rapido_order_number: N,
          rapido_status: "RETURNED",
        }),
        snap("cancelled", "2026-11-10T08:00:00Z", {
          rapido_order_number: N,
          rapido_status: "cancelled",
        }),
        // DELIVERED stored by the old webhook but never processed: still open
        snap("unprocessed", "2026-11-10T08:00:00Z", {
          rapido_order_number: N,
          rapido_status: "DELIVERED",
        }),
        snap("open", "2026-11-10T08:00:00Z", {
          rapido_order_number: N,
          rapido_status: "AT_HUB",
        }),
      ],
      { since: "2026-11-02", onlyOpen: true },
    )
    expect(picked.map((s) => s.id)).toEqual(["unprocessed", "open"])
  })

  it("without onlyOpen, finished orders are included", () => {
    const picked = selectSyncOrders(
      [
        snap("done", "2026-11-10T08:00:00Z", {
          rapido_order_number: N,
          rapido_delivered_at: "2026-11-11T08:00:00Z",
        }),
      ],
      { since: "2026-11-02", onlyOpen: false },
    )
    expect(picked).toHaveLength(1)
  })

  it("keeps only the orders asked for when orderIds is given", () => {
    const picked = selectSyncOrders(
      [
        snap("a", "2026-11-10T08:00:00Z", { rapido_order_number: N }),
        snap("b", "2026-11-10T08:00:00Z", { rapido_order_number: N }),
      ],
      { since: "2026-11-02", onlyOpen: false, orderIds: ["b"] },
    )
    expect(picked.map((s) => s.id)).toEqual(["b"])
  })
})

describe("sweepSince", () => {
  it("never goes back before the 2 Nov rule start", () => {
    expect(sweepSince(new Date("2026-11-29T08:00:00Z"))).toBe("2026-11-02")
  })
  it("is 90 days back once that is after 2 Nov", () => {
    expect(sweepSince(new Date("2027-03-01T08:00:00Z"))).toBe("2026-12-01")
  })
})

describe("findDuplicateNumbers", () => {
  it("lists RPD numbers carried by 2 or more orders", () => {
    const dups = findDuplicateNumbers([
      snap("a", "2026-11-10T08:00:00Z", { rapido_order_number: "RPD-1" }),
      snap("b", "2026-11-10T08:00:00Z", { rapido_order_number: "RPD-1" }),
      snap("c", "2026-11-10T08:00:00Z", { rapido_order_number: "RPD-2" }),
      snap("d", "2026-11-10T08:00:00Z", {}),
    ])
    expect([...dups.keys()]).toEqual(["RPD-1"])
    expect(dups.get("RPD-1")!.map((s) => s.id)).toEqual(["a", "b"])
  })
})
