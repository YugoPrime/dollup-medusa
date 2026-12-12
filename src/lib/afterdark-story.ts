/**
 * After Dark story: a discreet "Do not disturb" story (IS2393 set on a door
 * hanger) appended to the plan every 2nd day as a non-product filler slot.
 *
 * Configuration is env-var-driven, like the weekly filler (stories-filler.ts):
 *   STORIES_AFTERDARK_FROM — YYYY-MM-DD Mauritius date of the first story.
 *                            Empty/missing/invalid = off. Runs on FROM,
 *                            FROM+2, FROM+4…
 *   STORIES_AFTERDARK_TIME — HH:mm scheduled time (default "21:30")
 */

export type AfterDarkColour = "red" | "black"
export type AfterDarkStock = Record<AfterDarkColour, number>

export const AFTERDARK_TEMPLATES: Record<AfterDarkColour, string> = {
  red: "afterdark-dnd-red",
  black: "afterdark-dnd-black",
}

/** IS2393 Fur-Lined BDSM Set. Never IS2574 (its photo shows explicit toys). */
export const AFTERDARK_PRODUCT_HANDLE = "is2393"

const DEFAULT_TIME = "21:30"
const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/
const DAY_MS = 24 * 60 * 60 * 1000

/** Mauritius calendar date (YYYY-MM-DD) → UTC midnight ms, or null. */
function isoDateToUtcMs(raw: string | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((raw ?? "").trim())
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const ms = Date.UTC(year, month - 1, day)
  const back = new Date(ms)
  // Reject dates that roll over (e.g. 2026-02-31).
  if (
    back.getUTCFullYear() !== year ||
    back.getUTCMonth() !== month - 1 ||
    back.getUTCDate() !== day
  ) {
    return null
  }
  return ms
}

export function afterDarkEnabled(env: Record<string, string | undefined>): boolean {
  return isoDateToUtcMs(env.STORIES_AFTERDARK_FROM) != null
}

export function resolveAfterDarkForDate(
  planDate: string,
  env: Record<string, string | undefined>,
): { scheduledTime: string; turn: number } | null {
  const from = isoDateToUtcMs(env.STORIES_AFTERDARK_FROM)
  if (from == null) return null
  const plan = isoDateToUtcMs(planDate)
  if (plan == null) return null

  const diff = Math.round((plan - from) / DAY_MS)
  if (diff < 0 || diff % 2 !== 0) return null

  const rawTime = env.STORIES_AFTERDARK_TIME?.trim() ?? ""
  const scheduledTime = HH_MM.test(rawTime) ? rawTime : DEFAULT_TIME
  return { scheduledTime, turn: diff / 2 }
}

/** Even turn → red first, odd → black first; a sold-out colour is skipped. */
export function chooseAfterDarkColour(
  turn: number,
  stock: AfterDarkStock,
): AfterDarkColour | null {
  const order: AfterDarkColour[] = turn % 2 === 0 ? ["red", "black"] : ["black", "red"]
  for (const colour of order) {
    if ((stock[colour] ?? 0) > 0) return colour
  }
  return null
}

const COLOUR_KEYS = new Set(["color", "colour"])

export function stockByColour(
  variants: Array<{ options: Record<string, string>; inventory_quantity: number }>,
): AfterDarkStock {
  const stock: AfterDarkStock = { red: 0, black: 0 }
  for (const variant of variants) {
    for (const [key, value] of Object.entries(variant.options ?? {})) {
      if (!COLOUR_KEYS.has(key.trim().toLowerCase())) continue
      const colour = String(value ?? "").trim().toLowerCase()
      if (colour === "red" || colour === "black") {
        stock[colour] += Math.max(0, Number(variant.inventory_quantity) || 0)
      }
    }
  }
  return stock
}

export function isAfterDarkSlot(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object") return false
  const slug = (metadata as Record<string, unknown>).forced_template_slug
  return typeof slug === "string" && slug.startsWith("afterdark-")
}
