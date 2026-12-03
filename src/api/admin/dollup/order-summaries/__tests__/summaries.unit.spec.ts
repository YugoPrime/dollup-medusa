import {
  fulfillmentStatusOf,
  parseSummaryWindow,
  pickWindowIds,
  toSummary,
} from "../summaries"

// Shapes as query.graph returns them: quantities come both as plain numbers
// and as BigNumber raw objects ({ value, precision }).
const raw = (n: number) => ({ value: String(n), precision: 20 })
const item = (quantity: number, fulfilled: number) => ({
  quantity,
  raw_quantity: raw(quantity),
  detail: { fulfilled_quantity: fulfilled, raw_fulfilled_quantity: raw(fulfilled) },
})
const packed = { packed_at: "2026-12-01T08:00:00.000Z", shipped_at: null, delivered_at: null, canceled_at: null }
const shipped = { packed_at: "2026-12-01T08:00:00.000Z", shipped_at: "2026-12-01T09:00:00.000Z", delivered_at: null, canceled_at: null }
const delivered = { packed_at: "2026-12-01T08:00:00.000Z", shipped_at: null, delivered_at: "2026-12-01T10:00:00.000Z", canceled_at: null }
const canceled = { packed_at: "2026-12-01T08:00:00.000Z", shipped_at: null, delivered_at: null, canceled_at: "2026-12-01T11:00:00.000Z" }
const created = { packed_at: null, shipped_at: null, delivered_at: null, canceled_at: null }

describe("fulfillmentStatusOf (Medusa's getLastFulfillmentStatus, but 'fulfilled' only when sure)", () => {
  it.each<[string, Record<string, unknown>, string | null]>([
    ["no fulfillment", { fulfillments: [], items: [item(1, 0)] }, "not_fulfilled"],
    ["no fulfillment, items unreadable", { fulfillments: [], items: [{}] }, "not_fulfilled"],
    ["packed, every piece fulfilled", { fulfillments: [packed], items: [item(2, 2), item(1, 1)] }, "fulfilled"],
    ["packed, one piece missing", { fulfillments: [packed], items: [item(2, 1)] }, "partially_fulfilled"],
    ["packed + shipped", { fulfillments: [packed, shipped], items: [item(2, 2)] }, "partially_shipped"],
    ["shipped only", { fulfillments: [shipped], items: [item(1, 1)] }, "shipped"],
    ["delivered", { fulfillments: [delivered], items: [item(1, 1)] }, "delivered"],
    ["delivered, one piece missing", { fulfillments: [delivered], items: [item(2, 1)] }, "partially_delivered"],
    ["only a cancelled fulfillment", { fulfillments: [canceled], items: [item(1, 1)] }, "canceled"],
    ["cancelled + packed", { fulfillments: [canceled, packed], items: [item(1, 1)] }, "fulfilled"],
    ["created but never packed", { fulfillments: [created], items: [item(1, 1)] }, "not_fulfilled"],
    [
      "cancel wins over packed on the same fulfillment",
      { fulfillments: [{ ...packed, canceled_at: "2026-12-02T08:00:00.000Z" }], items: [item(1, 1)] },
      "canceled",
    ],
    [
      "plain numbers only (no raw objects)",
      { fulfillments: [packed], items: [{ quantity: 3, detail: { fulfilled_quantity: 3 } }] },
      "fulfilled",
    ],
    // Medusa skips an item whose fulfilled quantity is missing and could say
    // "fulfilled"; the admin would then drop a live order from prep. Say nothing.
    ["packed, an item without detail", { fulfillments: [packed], items: [item(1, 1), { quantity: 1 }] }, null],
    ["packed, items not loaded", { fulfillments: [packed] }, null],
    ["packed, no items at all", { fulfillments: [packed], items: [] }, null],
  ])("%s", (_label, order, want) => {
    expect(fulfillmentStatusOf(order)).toBe(want)
  })
})

describe("parseSummaryWindow", () => {
  it("reads a creation window and the status switch", () => {
    expect(
      parseSummaryWindow({ created_from: "2026-10-01", created_to: "2026-12-06", fulfillment: "1" }),
    ).toEqual({ created: { from: "2026-10-01", to: "2026-12-06" }, due: null, withStatus: true })
  })

  it("reads an optional delivery-day range", () => {
    expect(
      parseSummaryWindow({
        created_from: "2026-10-01",
        created_to: "2026-12-03",
        due_from: "2026-11-03",
        due_to: "2027-01-02",
      }),
    ).toEqual({
      created: { from: "2026-10-01", to: "2026-12-03" },
      due: { from: "2026-11-03", to: "2027-01-02" },
      withStatus: false,
    })
  })

  it.each<[Record<string, unknown>, string]>([
    [{}, "no window"],
    [{ created_from: "2026-10-01" }, "no created_to"],
    [{ created_from: "2026-12-06", created_to: "2026-10-01" }, "from after to"],
    [{ created_from: "2026-01-01", created_to: "2026-12-31" }, "creation window over 100 days"],
    [{ created_from: "2026-10-01", created_to: "2026-12-03", due_from: "2026-12-01" }, "due_from without due_to"],
    [{ created_from: "2026-10-01", created_to: "2026-12-03", due_from: "2026-01-01", due_to: "2026-12-31" }, "due range too long"],
    [{ created_from: "2026-02-31", created_to: "2026-03-05" }, "not a real day"],
  ])("rejects %j (%s)", (query) => {
    expect(parseSummaryWindow(query)).toHaveProperty("error")
  })
})

describe("pickWindowIds", () => {
  const order = (id: string, created_at: string, metadata: Record<string, unknown> | null = {}, status = "pending") => ({
    id,
    status,
    created_at,
    metadata,
  })

  it("keeps every order created in the window, by Mauritius day, cancelled ones too", () => {
    const ids = pickWindowIds(
      [
        // 30 Nov 23:59:59.999 in Mauritius (UTC+4): the day before the window.
        order("day-before", "2026-11-30T19:59:59.999Z"),
        // 1 Dec 00:00 in Mauritius.
        order("first-minute", "2026-11-30T20:00:00.000Z"),
        order("cancelled-inside", "2026-12-02T08:00:00.000Z", {}, "canceled"),
        // 3 Dec 23:59:59.999 in Mauritius.
        order("last-minute", "2026-12-03T19:59:59.999Z"),
        order("day-after", "2026-12-03T20:00:00.000Z"),
      ],
      { created: { from: "2026-12-01", to: "2026-12-03" }, due: null },
    )
    expect(ids).toEqual(["first-minute", "cancelled-inside", "last-minute"])
  })

  it("adds older orders due in the delivery range, except cancelled ones", () => {
    const ids = pickWindowIds(
      [
        order("taken-early-due-inside", "2026-08-31T08:00:00.000Z", { delivery_date: "2026-12-02" }),
        order("taken-early-cancelled", "2026-08-31T08:00:00.000Z", { delivery_date: "2026-12-02" }, "canceled"),
        order("taken-early-due-later", "2026-08-31T08:00:00.000Z", { delivery_date: "2026-12-09" }),
        order("taken-early-undated", "2026-08-31T08:00:00.000Z", {}),
        order("inside", "2026-12-01T08:00:00.000Z", { delivery_date: "2026-12-09" }),
      ],
      { created: { from: "2026-12-01", to: "2026-12-03" }, due: { from: "2026-12-01", to: "2026-12-03" } },
    )
    expect(ids).toEqual(["taken-early-due-inside", "inside"])
  })
})

describe("toSummary", () => {
  const source = {
    id: "order_1",
    created_at: "2026-12-01T08:00:00.000Z",
    status: "pending",
    metadata: {
      dm_status: "ready",
      delivery_method: "Postage",
      delivery_date: "2026-12-02",
      replaced_by_order_id: "order_2",
      notes: "call before",
      pseudo: "insta_name",
    },
  }

  it("carries only the fields the admin's prep and planning rules read", () => {
    expect(toSummary(source, "fulfilled")).toEqual({
      id: "order_1",
      created_at: "2026-12-01T08:00:00.000Z",
      status: "pending",
      fulfillment_status: "fulfilled",
      metadata: {
        dm_status: "ready",
        delivery_method: "Postage",
        delivery_date: "2026-12-02",
        replaced_by_order_id: "order_2",
      },
    })
  })

  it("leaves out keys the order doesn't have, and the status when it wasn't asked for", () => {
    expect(toSummary({ ...source, metadata: { delivery_method: "Pick Up" } }, undefined)).toEqual({
      id: "order_1",
      created_at: "2026-12-01T08:00:00.000Z",
      status: "pending",
      metadata: { delivery_method: "Pick Up" },
    })
    expect(toSummary({ ...source, metadata: null }, null)).toEqual({
      id: "order_1",
      created_at: "2026-12-01T08:00:00.000Z",
      status: "pending",
      fulfillment_status: null,
      metadata: {},
    })
  })
})
