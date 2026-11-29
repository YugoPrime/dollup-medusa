import type { RapidoOrderState } from "../client"
import {
  BANK_METHOD,
  planRapidoSync,
  RULE_START,
  type OrderSnapshot,
} from "../sync-plan"

const NOW = new Date("2026-11-29T08:00:00.000Z")

function order(over: Partial<OrderSnapshot> = {}): OrderSnapshot {
  const merged = {
    id: "order_1",
    displayId: 1001,
    createdAt: "2026-11-20T10:00:00.000Z",
    metadata: { rapido_order_number: "RPD-2026-010472", sale_type: "unpaid" },
    delivered: false,
    ...over,
  }
  return { ...merged, ruleDate: "ruleDate" in over ? (over.ruleDate as string | null) : merged.createdAt }
}

function rapido(over: Partial<RapidoOrderState> = {}): RapidoOrderState {
  return {
    orderNumber: "RPD-2026-010472",
    status: "DELIVERED",
    codAmount: 800,
    codStatus: "PENDING",
    externalOrderRef: "order_1",
    trackingNumbers: [],
    ...over,
  }
}

describe("planRapidoSync", () => {
  it("exports the rule start and the bank method", () => {
    expect(RULE_START).toBe("2026-11-02")
    expect(BANK_METHOD).toBe("Juice / Bank Transfer")
  })

  it("always records Rapido's status, cod status, sync time and tracking", () => {
    const plan = planRapidoSync(
      order(),
      rapido({ status: "AT_HUB", trackingNumbers: ["RPD-TRK-1"] }),
      NOW,
    )
    expect(plan.metadata).toEqual({
      rapido_status: "AT_HUB",
      rapido_cod_status: "PENDING",
      rapido_synced_at: NOW.toISOString(),
      rapido_tracking: "RPD-TRK-1",
    })
    expect(plan.markDelivered).toBe(false)
    expect(plan.payCod).toBeNull()
  })

  it("leaves rapido_tracking out when Rapido has no tracking number", () => {
    const plan = planRapidoSync(order(), rapido({ status: "AT_HUB" }), NOW)
    expect(plan.metadata).not.toHaveProperty("rapido_tracking")
  })

  it("delivered with cash collected on an unpaid order: delivered, paid, bank transfer", () => {
    const plan = planRapidoSync(order(), rapido(), NOW)
    expect(plan.markDelivered).toBe(true)
    expect(plan.payCod).toBe(800)
    expect(plan.metadata).toMatchObject({
      sale_type: "paid",
      payment_method: BANK_METHOD,
      rapido_payment_auto: true,
      rapido_delivered_at: NOW.toISOString(),
    })
    expect(plan.changes).toEqual(
      expect.arrayContaining([
        "mark delivered",
        "mark paid Rs 800",
        `payment_method (none) → ${BANK_METHOD}`,
      ]),
    )
  })

  it("staff already marked it paid with the default Cash: no second payment, method → bank", () => {
    const plan = planRapidoSync(
      order({
        metadata: {
          rapido_order_number: "RPD-2026-010472",
          sale_type: "paid",
          payment_method: "Cash",
        },
      }),
      rapido(),
      NOW,
    )
    expect(plan.payCod).toBeNull()
    expect(plan.metadata.payment_method).toBe(BANK_METHOD)
    expect(plan.metadata).not.toHaveProperty("sale_type")
    expect(plan.changes).toContain(`payment_method Cash → ${BANK_METHOD}`)
  })

  it("a cash statement already applied keeps Cash when DELIVERED arrives later", () => {
    const plan = planRapidoSync(
      order({
        metadata: {
          rapido_order_number: "RPD-2026-010472",
          sale_type: "paid",
          payment_method: "Cash",
          rapido_settlement: { no: "STM-1", via: "cash" },
        },
      }),
      rapido(),
      NOW,
    )
    expect(plan.metadata).not.toHaveProperty("payment_method")
    expect(plan.payCod).toBeNull()
  })

  it("a prepaid record from a cash statement didn't set Cash: Cash still → bank", () => {
    const plan = planRapidoSync(
      order({
        metadata: {
          rapido_order_number: "RPD-2026-010472",
          sale_type: "paid",
          payment_method: "Cash",
          rapido_settlement: { no: "STM-1", via: "cash", cod: 0, prepaid: true },
        },
      }),
      rapido(),
      NOW,
    )
    expect(plan.metadata.payment_method).toBe(BANK_METHOD)
  })

  it.each(["Card", "Other", "MCB Juice", "Bank Transfer", BANK_METHOD])(
    "never changes payment method %s",
    (method) => {
      const plan = planRapidoSync(
        order({
          metadata: {
            rapido_order_number: "RPD-2026-010472",
            sale_type: "paid",
            payment_method: method,
          },
        }),
        rapido(),
        NOW,
      )
      expect(plan.metadata).not.toHaveProperty("payment_method")
    },
  )

  it("prepaid (no cash collected): delivered only, payment untouched", () => {
    const plan = planRapidoSync(order(), rapido({ codAmount: 0 }), NOW)
    expect(plan.markDelivered).toBe(true)
    expect(plan.payCod).toBeNull()
    expect(plan.metadata).not.toHaveProperty("payment_method")
    expect(plan.metadata).not.toHaveProperty("sale_type")
  })

  it("order created before 2 Nov: delivered still marked, payment untouched", () => {
    const plan = planRapidoSync(
      order({ createdAt: "2026-10-30T10:00:00.000Z" }),
      rapido(),
      NOW,
    )
    expect(plan.markDelivered).toBe(true)
    expect(plan.payCod).toBeNull()
    expect(plan.metadata).not.toHaveProperty("payment_method")
    expect(plan.metadata).not.toHaveProperty("sale_type")
  })

  it("an order heavy-edited on 5 Nov from a 20 Sep original: payment untouched (the VAT export dates it 20 Sep)", () => {
    const plan = planRapidoSync(
      order({
        createdAt: "2026-11-05T10:00:00.000Z",
        ruleDate: "2026-09-20T10:00:00.000Z",
      }),
      rapido(),
      NOW,
    )
    expect(plan.markDelivered).toBe(true)
    expect(plan.payCod).toBeNull()
    expect(plan.metadata).not.toHaveProperty("payment_method")
  })

  it("an edited order whose original can't be found (ruleDate null): payment untouched", () => {
    const plan = planRapidoSync(order({ ruleDate: null }), rapido(), NOW)
    expect(plan.payCod).toBeNull()
    expect(plan.metadata).not.toHaveProperty("payment_method")
  })

  it("statusOnly (before the catch-up is approved): DELIVERED is stored, nothing else", () => {
    const plan = planRapidoSync(
      order({ metadata: { rapido_order_number: "RPD-2026-010472", payment_method: "Cash", sale_type: "paid" } }),
      rapido(),
      NOW,
      { statusOnly: true },
    )
    expect(plan.markDelivered).toBe(false)
    expect(plan.payCod).toBeNull()
    expect(Object.keys(plan.metadata).sort()).toEqual(
      ["rapido_cod_status", "rapido_status", "rapido_synced_at"].sort(),
    )
  })

  it("1 Nov 23:00 Mauritius time is still before the rule start", () => {
    // 2026-11-01T23:00+04:00 = 19:00 UTC on 1 Nov
    const plan = planRapidoSync(
      order({ createdAt: "2026-11-01T19:00:00.000Z" }),
      rapido(),
      NOW,
    )
    expect(plan.payCod).toBeNull()
  })

  it("2 Nov 00:30 Mauritius time is inside the rule", () => {
    // 2026-11-02T00:30+04:00 = 20:30 UTC on 1 Nov
    const plan = planRapidoSync(
      order({ createdAt: "2026-11-01T20:30:00.000Z" }),
      rapido(),
      NOW,
    )
    expect(plan.payCod).toBe(800)
  })

  it("already delivered and paid: nothing to mark, no payment", () => {
    const plan = planRapidoSync(
      order({
        delivered: true,
        metadata: { rapido_order_number: "RPD-2026-010472", sale_type: "paid" },
      }),
      rapido(),
      NOW,
    )
    expect(plan.markDelivered).toBe(false)
    expect(plan.payCod).toBeNull()
  })

  it("DELIVERED seen before (rapido_delivered_at set): no delivered/paid/method effects again", () => {
    const plan = planRapidoSync(
      order({
        metadata: {
          rapido_order_number: "RPD-2026-010472",
          sale_type: "unpaid",
          payment_method: "Cash",
          rapido_delivered_at: "2026-11-28T08:00:00.000Z",
        },
      }),
      rapido(),
      NOW,
    )
    expect(plan.markDelivered).toBe(false)
    expect(plan.payCod).toBeNull()
    expect(Object.keys(plan.metadata).sort()).toEqual(
      ["rapido_cod_status", "rapido_status", "rapido_synced_at"].sort(),
    )
  })

  it("RETURNED: only the status keys", () => {
    const plan = planRapidoSync(
      order(),
      rapido({ status: "RETURNED", codStatus: "REVERSED" }),
      NOW,
    )
    expect(plan.markDelivered).toBe(false)
    expect(plan.payCod).toBeNull()
    expect(Object.keys(plan.metadata).sort()).toEqual(
      ["rapido_cod_status", "rapido_status", "rapido_synced_at"].sort(),
    )
  })

  it("lists a status change for the dry run", () => {
    const plan = planRapidoSync(
      order({
        metadata: {
          rapido_order_number: "RPD-2026-010472",
          rapido_status: "READY_FOR_PICKUP",
        },
      }),
      rapido({ status: "AT_HUB" }),
      NOW,
    )
    expect(plan.changes).toEqual(["rapido_status READY_FOR_PICKUP → AT_HUB"])
  })

  it("no cod status from Rapido deletes the key (Medusa merge: empty string removes)", () => {
    const plan = planRapidoSync(
      order(),
      rapido({ status: "AT_HUB", codStatus: null }),
      NOW,
    )
    expect(plan.metadata.rapido_cod_status).toBe("")
  })
})
