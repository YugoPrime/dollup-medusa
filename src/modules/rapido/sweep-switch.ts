/**
 * The hourly Rapido sweep stays off until the 2 Nov catch-up has been applied
 * on Rahvi's OK (spec section 4: the catch-up runs for real only after its
 * dry run is approved). Otherwise the first sweep after the deploy would do
 * the whole catch-up unreviewed. The switch is store.metadata
 * .rapido_sweep_enabled_at, set by POST /admin/dollup/rapido/sync with
 * enableSweep: true. No migration, no env change, no restart.
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"

const KEY = "rapido_sweep_enabled_at"

async function firstStore(scope: MedusaContainer) {
  const storeModule = scope.resolve(Modules.STORE)
  const [store] = await storeModule.listStores({}, { take: 1 })
  return { storeModule, store }
}

export async function isSweepEnabled(scope: MedusaContainer): Promise<boolean> {
  const { store } = await firstStore(scope)
  const value = (store?.metadata as Record<string, unknown> | null | undefined)?.[KEY]
  return typeof value === "string" && value !== ""
}

export async function enableSweep(scope: MedusaContainer, now: Date): Promise<void> {
  const { storeModule, store } = await firstStore(scope)
  if (!store) throw new Error("no store to hold the sweep switch")
  // Store updates replace metadata whole (unlike orders): keep what's there.
  const current = (store.metadata ?? {}) as Record<string, unknown>
  await storeModule.updateStores(store.id, {
    metadata: { ...current, [KEY]: now.toISOString() },
  })
}
