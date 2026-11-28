/** Body of POST /admin/dollup/rapido/sync. Pure validation. */
export type SyncRequest = {
  since: string
  dryRun: boolean
  /** Limit a run to these orders (e.g. the ones a dry run listed). */
  orderIds: string[] | undefined
  /** Turn the hourly sweep on (only with a real run). */
  enableSweep: boolean
}

const EARLIEST = "2026-09-01"
const MAX_IDS = 500

function isDay(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

export function parseSyncRequest(body: unknown): SyncRequest | { error: string } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>

  if (!isDay(b.since)) return { error: "since must be a date (yyyy-mm-dd)" }
  if (b.since < EARLIEST) return { error: `since can't be before ${EARLIEST}` }
  if (typeof b.dryRun !== "boolean") return { error: "dryRun must be true or false" }

  let orderIds: string[] | undefined
  if (b.orderIds !== undefined) {
    if (
      !Array.isArray(b.orderIds) ||
      b.orderIds.length > MAX_IDS ||
      !b.orderIds.every((id) => typeof id === "string" && id.trim() !== "")
    ) {
      return { error: "orderIds must be a list of order ids" }
    }
    orderIds = b.orderIds as string[]
  }

  if (b.enableSweep !== undefined && typeof b.enableSweep !== "boolean") {
    return { error: "enableSweep must be true or false" }
  }
  const enableSweep = b.enableSweep === true
  if (enableSweep && b.dryRun) return { error: "enableSweep needs dryRun false" }

  return { since: b.since, dryRun: b.dryRun, orderIds, enableSweep }
}
