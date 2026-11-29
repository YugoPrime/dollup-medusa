import { parseSyncRequest } from "../sync-request"

describe("parseSyncRequest", () => {
  it("accepts a dry run since 2 Nov", () => {
    expect(parseSyncRequest({ since: "2026-11-02", dryRun: true })).toEqual({
      since: "2026-11-02",
      dryRun: true,
      orderIds: undefined,
      enableSweep: false,
    })
  })

  it("accepts a real run limited to some orders, turning the sweep on", () => {
    expect(
      parseSyncRequest({
        since: "2026-11-02",
        dryRun: false,
        orderIds: ["order_a", "order_b"],
        enableSweep: true,
      }),
    ).toEqual({
      since: "2026-11-02",
      dryRun: false,
      orderIds: ["order_a", "order_b"],
      enableSweep: true,
    })
  })

  it.each([
    [{ dryRun: true }, "since must be a date (yyyy-mm-dd)"],
    [{ since: "2/11/2026", dryRun: true }, "since must be a date (yyyy-mm-dd)"],
    [{ since: "2026-13-01", dryRun: true }, "since must be a date (yyyy-mm-dd)"],
    [{ since: "2026-08-31", dryRun: true }, "since can't be before 2026-09-01"],
    [{ since: "2026-11-02" }, "dryRun must be true or false"],
    [{ since: "2026-11-02", dryRun: "no" }, "dryRun must be true or false"],
    [
      { since: "2026-11-02", dryRun: false, orderIds: "order_a" },
      "orderIds must be a list of order ids",
    ],
    [
      { since: "2026-11-02", dryRun: false, orderIds: [""] },
      "orderIds must be a list of order ids",
    ],
    [
      { since: "2026-11-02", dryRun: false, enableSweep: "yes" },
      "enableSweep must be true or false",
    ],
    [null, "since must be a date (yyyy-mm-dd)"],
  ])("rejects %p", (body, message) => {
    expect(parseSyncRequest(body)).toEqual({ error: message })
  })

  it("refuses turning the sweep on from a dry run", () => {
    expect(
      parseSyncRequest({ since: "2026-11-02", dryRun: true, enableSweep: true }),
    ).toEqual({ error: "enableSweep needs dryRun false" })
  })
})
