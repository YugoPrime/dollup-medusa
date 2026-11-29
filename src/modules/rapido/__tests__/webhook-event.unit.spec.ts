import type { OrderSnapshot } from "../sync-plan"
import { readWebhookEvent, webhookTarget } from "../webhook-event"

function snap(metadata: Record<string, unknown>): OrderSnapshot {
  return {
    id: "order_923",
    displayId: 923,
    createdAt: "2026-08-31T08:00:00Z",
    ruleDate: "2026-08-31T08:00:00Z",
    metadata,
    delivered: false,
  }
}

function ev(orderNumber: string | null) {
  return {
    type: "ORDER_STATUS_CHANGED",
    orderNumber,
    externalOrderRef: "order_923",
    status: "RETURNED",
    codStatus: null,
  }
}

describe("webhookTarget", () => {
  it("no Doll Up order: ignored", () => {
    expect(webhookTarget(ev("RPD-1"), undefined)).toEqual({
      ignore: "no Doll Up order for this event",
    })
  })
  it("same RPD number on both sides: that number", () => {
    expect(
      webhookTarget(ev("RPD-1"), snap({ rapido_order_number: "RPD-1" })),
    ).toEqual({ orderNumber: "RPD-1" })
  })
  it("event without a number: the order's number", () => {
    expect(
      webhookTarget(ev(null), snap({ rapido_order_number: "RPD-1" })),
    ).toEqual({ orderNumber: "RPD-1" })
  })
  it("an old Rapido order pointing at an order that now carries another number: ignored", () => {
    expect(
      webhookTarget(
        ev("RPD-2026-006711"),
        snap({ rapido_order_number: "RPD-2026-012615" }),
      ),
    ).toEqual({
      ignore: "event is for RPD-2026-006711, the order carries RPD-2026-012615",
    })
  })
  it("the order carries no Rapido number: ignored", () => {
    expect(webhookTarget(ev("RPD-1"), snap({}))).toEqual({
      ignore: "the order carries no Rapido number",
    })
  })
})

describe("readWebhookEvent", () => {
  it("reads top-level fields", () => {
    expect(
      readWebhookEvent({ orderNumber: "RPD-1", status: "DELIVERED" }),
    ).toEqual({
      type: null,
      orderNumber: "RPD-1",
      externalOrderRef: null,
      status: "DELIVERED",
      codStatus: null,
    })
  })

  it("reads fields nested under data, and the event type", () => {
    expect(
      readWebhookEvent({
        event: "ORDER_STATUS_CHANGED",
        data: {
          orderNumber: "RPD-1",
          externalOrderRef: "order_x",
          status: "AT_HUB",
          codStatus: "PENDING",
        },
      }),
    ).toEqual({
      type: "ORDER_STATUS_CHANGED",
      orderNumber: "RPD-1",
      externalOrderRef: "order_x",
      status: "AT_HUB",
      codStatus: "PENDING",
    })
  })

  it("a test ping has only a type", () => {
    expect(readWebhookEvent({ event: "TEST" })).toEqual({
      type: "TEST",
      orderNumber: null,
      externalOrderRef: null,
      status: null,
      codStatus: null,
    })
  })

  it("accepts `type` as the event name too", () => {
    expect(readWebhookEvent({ type: "order.updated" }).type).toBe(
      "order.updated",
    )
  })

  it("ignores empty strings and non-strings", () => {
    expect(
      readWebhookEvent({ orderNumber: "", externalOrderRef: 42, status: " " }),
    ).toEqual({
      type: null,
      orderNumber: null,
      externalOrderRef: null,
      status: null,
      codStatus: null,
    })
  })

  it.each([null, "text", 5, []])("anything that isn't an object: all null (%p)", (body) => {
    expect(readWebhookEvent(body)).toEqual({
      type: null,
      orderNumber: null,
      externalOrderRef: null,
      status: null,
      codStatus: null,
    })
  })
})
