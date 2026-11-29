import { enableSweep, isSweepEnabled } from "../sweep-switch"

function fakeScope(metadata: Record<string, unknown> | null) {
  const store = { id: "store_1", metadata }
  const updateStores = jest.fn().mockResolvedValue(store)
  const storeModule = { listStores: jest.fn().mockResolvedValue([store]), updateStores }
  return { scope: { resolve: () => storeModule } as never, updateStores }
}

describe("sweep switch", () => {
  it("is off without the key", async () => {
    const { scope } = fakeScope({ other: 1 })
    await expect(isSweepEnabled(scope)).resolves.toBe(false)
  })
  it("is on with the key", async () => {
    const { scope } = fakeScope({ rapido_sweep_enabled_at: "2026-11-30T08:00:00.000Z" })
    await expect(isSweepEnabled(scope)).resolves.toBe(true)
  })
  it("turning it on keeps the store's other metadata (store updates replace metadata whole)", async () => {
    const { scope, updateStores } = fakeScope({ other: 1, keep: "me" })
    await enableSweep(scope, new Date("2026-11-30T08:00:00.000Z"))
    expect(updateStores).toHaveBeenCalledWith("store_1", {
      metadata: { other: 1, keep: "me", rapido_sweep_enabled_at: "2026-11-30T08:00:00.000Z" },
    })
  })
})
