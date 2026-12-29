import { moduleIntegrationTestRunner } from "@medusajs/test-utils"

import { GIFT_VOUCHER_MODULE } from ".."
import GiftVoucher from "../models/gift-voucher"
import GiftVoucherUse from "../models/gift-voucher-use"
import GiftVoucherModuleService, { ONE_PER_ORDER } from "../service"

// localhost:5432 on the owner's laptop is a tunnel to the PRODUCTION database,
// and the runner creates and drops databases on whatever it is pointed at.
if (!process.env.DB_PORT || process.env.DB_PORT === "5432") {
  throw new Error("Set DB_HOST/DB_PORT/DB_USERNAME/DB_PASSWORD to a throwaway Postgres first (never port 5432).")
}

jest.setTimeout(60_000)

const request = {
  amount_mur: 1000,
  recipient_name: "Anaïs",
  sender_name: "Maya",
  message: "",
  buyer_name: "Maya",
  buyer_phone: "57123456",
  buyer_email: "maya@example.com",
  source: "website" as const,
}

moduleIntegrationTestRunner<GiftVoucherModuleService>({
  moduleName: GIFT_VOUCHER_MODULE,
  moduleModels: [GiftVoucher, GiftVoucherUse],
  resolve: "./src/modules/gift-voucher",
  testSuite: ({ service }) => {
    const active = async (amount_mur = 1000) => {
      const v = await service.createRequest({ ...request, amount_mur })
      return (await service.activate(v.id, "Juice / Bank Transfer")).voucher
    }
    const balance = async (id: string) => (await service.retrieveGiftVoucher(id)).balance_mur

    describe("gift voucher ledger", () => {
      it("starts unpaid, and can't be spent until it is paid", async () => {
        const v = await service.createRequest(request)
        expect(v).toMatchObject({ status: "pending", balance_mur: 1000, expires_at: null })
        expect(v.number).toBeGreaterThan(0)
        await expect(service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 500 })).rejects.toThrow("isn't paid yet")

        const first = await service.activate(v.id, "Cash")
        const second = await service.activate(v.id, "Card")
        expect(first.activated).toBe(true)
        expect(second.activated).toBe(false)
        expect(second.voucher.payment_method).toBe("Cash")
        expect(second.voucher.expires_at).toEqual(first.voucher.expires_at)
      })

      it("finds a voucher by a sloppily typed code", async () => {
        const v = await active()
        expect((await service.findByCode(v.code.toLowerCase().replace(/-/g, " ")))?.id).toBe(v.id)
        expect(await service.findByCode("XMAS10")).toBeNull()
      })

      it("takes what the order owes, and keeps the rest for next time", async () => {
        const v = await active()
        expect(await service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 600 })).toMatchObject({ usedMur: 600, balanceMur: 400 })
        expect(await service.spend({ voucherId: v.id, orderId: "order_2", maxMur: 900 })).toMatchObject({ usedMur: 400, balanceMur: 0 })
        await expect(service.spend({ voucherId: v.id, orderId: "order_3", maxMur: 100 })).rejects.toThrow("used up")
      })

      it("spends once per order, however often it is asked", async () => {
        const v = await active()
        await service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 600 })
        expect(await service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 600 })).toMatchObject({ usedMur: 600, balanceMur: 400 })
        expect(await balance(v.id)).toBe(400)
      })

      it("never overspends when many orders arrive at once", async () => {
        const v = await active()
        const results = await Promise.allSettled(
          Array.from({ length: 8 }, (_, i) => service.spend({ voucherId: v.id, orderId: `order_${i}`, maxMur: 300 })),
        )
        const used = results.reduce((s, r) => s + (r.status === "fulfilled" ? r.value.usedMur : 0), 0)
        expect(used).toBe(1000)
        expect(await balance(v.id)).toBe(0)
      })

      it("gives the money back once when an order is cancelled", async () => {
        const v = await active()
        await service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 700 })
        const back = await Promise.all([service.giveBack("order_1"), service.giveBack("order_1"), service.giveBack("order_1")])
        expect(back.every((b) => b?.voucherId === v.id)).toBe(true)
        expect(back.reduce((s, b) => s + (b?.returnedMur ?? 0), 0)).toBe(700)
        expect(await balance(v.id)).toBe(1000)
        expect(await service.giveBack("order_unknown")).toBeNull()
        // The same order can use it again afterwards (voucher put back on by the team).
        expect(await service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 700 })).toMatchObject({ usedMur: 700 })
      })

      it("gives the money back to the right voucher when an order has had two", async () => {
        const [first, second] = [await active(), await active(500)]
        await service.spend({ voucherId: first.id, orderId: "order_1", maxMur: 800 })
        await service.giveBack("order_1")
        await service.spend({ voucherId: second.id, orderId: "order_1", maxMur: 800 })
        expect([await balance(first.id), await balance(second.id)]).toEqual([1000, 0])

        expect(await service.giveBack("order_1")).toEqual({ voucherId: second.id, returnedMur: 500 })
        expect([await balance(first.id), await balance(second.id)]).toEqual([1000, 500])
        // Asked again (the order is edited after its cancellation): still the last one it had.
        expect(await service.giveBack("order_1")).toEqual({ voucherId: second.id, returnedMur: 0 })
      })

      it("takes one voucher per order, also when two arrive at once", async () => {
        const vouchers = await Promise.all([active(), active(), active()])
        const results = await Promise.allSettled(
          vouchers.map((v) => service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 300 })),
        )
        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1)
        expect(results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason.message)).toEqual([
          ONE_PER_ORDER,
          ONE_PER_ORDER,
        ])
        const balances = await Promise.all(vouchers.map((v) => balance(v.id)))
        expect(balances.sort()).toEqual([1000, 1000, 700])
      })

      it("adds up a long history", async () => {
        const v = await active()
        for (let i = 0; i < 12; i++) {
          await service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 100 })
          await service.giveBack("order_1")
        }
        expect(await service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 100 })).toMatchObject({ balanceMur: 900, repeated: false })
        expect(await service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 100 })).toMatchObject({ balanceMur: 900, repeated: true })
      })

      it("refuses an expired voucher, except to move what an order already used", async () => {
        const v = await active()
        await service.updateGiftVouchers({ id: v.id, expires_at: new Date(Date.now() - 1000) })
        await expect(service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 300 })).rejects.toThrow("expired")
        // The new order owes 300, the old one had used 200: the other 100 is new spending.
        expect(await service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 300, movedMur: 200 })).toMatchObject({ usedMur: 200 })
      })

      it("leaves at least 30 days to spend money that came back", async () => {
        const v = await active()
        const day = 24 * 60 * 60 * 1000
        const expiresIn = async () => (Number((await service.retrieveGiftVoucher(v.id)).expires_at) - Date.now()) / day
        await service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 100 })
        await service.giveBack("order_1")
        expect(await expiresIn()).toBeGreaterThan(360)

        await service.spend({ voucherId: v.id, orderId: "order_2", maxMur: 100 })
        await service.updateGiftVouchers({ id: v.id, expires_at: new Date(Date.now() - day) })
        await service.giveBack("order_2")
        expect(await expiresIn()).toBeGreaterThanOrEqual(30)
        expect(await expiresIn()).toBeLessThan(31)
        expect(await service.spend({ voucherId: v.id, orderId: "order_3", maxMur: 1000 })).toMatchObject({ usedMur: 1000 })
      })

      it("cancels only a voucher nobody has spent from", async () => {
        const spent = await active()
        await service.spend({ voucherId: spent.id, orderId: "order_1", maxMur: 1 })
        await expect(service.cancelVoucher(spent.id)).rejects.toThrow("already spent")
        const unused = await active()
        expect((await service.cancelVoucher(unused.id)).status).toBe("cancelled")
        await expect(service.activate(unused.id, "Cash")).rejects.toThrow("cancelled")
      })

      it("adds up what was sold and what is still to spend", async () => {
        await service.createRequest(request)
        const v = await active(2000)
        await service.spend({ voucherId: v.id, orderId: "order_1", maxMur: 500 })
        expect(await service.totals()).toEqual({ pending_count: 1, sold_mur: 2000, to_spend_mur: 1500 })
      })
    })
  },
})
