import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

import loyaltyAwardSubscriber from "../../subscribers/loyalty-award"

const base = {
  id: "order_1",
  display_id: 101,
  customer_id: "cus_1",
  currency_code: "mur",
  total: 1950,
}

describe("loyalty-award subscriber", () => {
  let order: Record<string, unknown>
  const awardPoints = jest.fn()
  const logger = { info: jest.fn(), error: jest.fn(), warn: jest.fn() }
  const container = {
    resolve: (key: unknown) => {
      if (key === ContainerRegistrationKeys.LOGGER) return logger
      if (key === Modules.ORDER) return { retrieveOrder: async () => order }
      return { getSettings: async () => ({ earn_rate_per_100_mur: 2 }), awardPoints }
    },
  }

  beforeEach(() => {
    awardPoints.mockReset()
    logger.info.mockReset()
  })

  it("doubles a website order on 7 Dec", async () => {
    order = { ...base, created_at: new Date("2026-12-07T06:00:00Z"), metadata: { cart_type: "instock" } }
    await loyaltyAwardSubscriber({ event: { data: { id: "order_1" } }, container } as any)
    expect(awardPoints).toHaveBeenCalledWith("cus_1", 78, {
      orderId: "order_1",
      reason: "Order #101 completed (double points)",
    })
  })

  it("single for an order with no cart_type and no source on 7 Dec", async () => {
    order = { ...base, created_at: new Date("2026-12-07T06:00:00Z"), metadata: { dm_status: "confirmed" } }
    await loyaltyAwardSubscriber({ event: { data: { id: "order_1" } }, container } as any)
    expect(awardPoints).toHaveBeenCalledWith("cus_1", 39, {
      orderId: "order_1",
      reason: "Order #101 completed",
    })
  })

  it("no points for a DM order (source dm_admin)", async () => {
    order = { ...base, created_at: new Date("2026-12-08T06:00:00Z"), metadata: { source: "dm_admin", dm_status: "ready" } }
    await loyaltyAwardSubscriber({ event: { data: { id: "order_1" } }, container } as any)
    expect(awardPoints).not.toHaveBeenCalled()
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining("not a website order"))
  })

  it("no points for a Hermes order", async () => {
    order = { ...base, created_at: new Date("2026-12-08T06:00:00Z"), metadata: { source: "hermes" } }
    await loyaltyAwardSubscriber({ event: { data: { id: "order_1" } }, container } as any)
    expect(awardPoints).not.toHaveBeenCalled()
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining("not a website order"))
  })

  it("single for a website order on 8 Dec", async () => {
    order = { ...base, created_at: new Date("2026-12-08T06:00:00Z"), metadata: { cart_type: "instock" } }
    await loyaltyAwardSubscriber({ event: { data: { id: "order_1" } }, container } as any)
    expect(awardPoints).toHaveBeenCalledWith("cus_1", 39, {
      orderId: "order_1",
      reason: "Order #101 completed",
    })
  })

  describe("skips still win on a double-points day", () => {
    const doubleDay = new Date("2026-12-07T06:00:00Z")

    it("guest order (no customer_id) is not awarded", async () => {
      order = { ...base, customer_id: null, created_at: doubleDay, metadata: { cart_type: "instock" } }
      await loyaltyAwardSubscriber({ event: { data: { id: "order_1" } }, container } as any)
      expect(awardPoints).not.toHaveBeenCalled()
    })

    it("loyalty_skip order is not awarded", async () => {
      order = {
        ...base,
        created_at: doubleDay,
        metadata: { cart_type: "instock", loyalty_skip: true },
      }
      await loyaltyAwardSubscriber({ event: { data: { id: "order_1" } }, container } as any)
      expect(awardPoints).not.toHaveBeenCalled()
    })

    it("non-MUR order is not awarded", async () => {
      order = { ...base, currency_code: "eur", created_at: doubleDay, metadata: { cart_type: "instock" } }
      await loyaltyAwardSubscriber({ event: { data: { id: "order_1" } }, container } as any)
      expect(awardPoints).not.toHaveBeenCalled()
    })
  })
})
