/**
 * After Dark story: a discreet "Do not disturb" story (IS2393 set on a door
 * hanger) appended to the plan every 2nd day as a non-product filler slot.
 *
 * Configuration is env-var-driven, like the weekly filler (stories-filler.ts):
 *   STORIES_AFTERDARK_FROM — YYYY-MM-DD Mauritius date of the first story.
 *                            Empty/missing/invalid = off. Runs on FROM,
 *                            FROM+2, FROM+4… Emptying or moving it also
 *                            cancels a story already planned for a date
 *                            that is no longer an After Dark day.
 *   STORIES_AFTERDARK_TIME — HH:mm scheduled time (default "21:30")
 */

import { mauritiusToday } from "./mauritius-date"
import { isBreakStoryDay } from "./shop-break"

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

export function resolveAfterDarkForDate(
  planDate: string,
  env: Record<string, string | undefined>,
): { scheduledTime: string; turn: number } | null {
  const from = isoDateToUtcMs(env.STORIES_AFTERDARK_FROM)
  if (from == null) return null
  const plan = isoDateToUtcMs(planDate)
  if (plan == null) return null
  // No After Dark during the holiday break (31 Dec – 13 Jan). This one rule
  // drives planning and publishing alike, so a slot planned before the
  // break code was deployed is skipped too (shouldSkipAfterDarkPublish).
  if (isBreakStoryDay(planDate.trim(), env)) return null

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
  variants: Array<{ options: Record<string, string | null | undefined>; inventory_quantity: number }>,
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

/**
 * True when a slot is a forced-template filler (how-to-order, After Dark…).
 * Same rule as `readForcedTemplate` in stories-render/batch.ts, kept here so
 * pure helpers and the stories service don't import the render module.
 */
export function hasForcedTemplate(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object") return false
  const slug = (metadata as Record<string, unknown>).forced_template_slug
  return typeof slug === "string" && slug.length > 0
}

export type AddAfterDarkSlotResult =
  | { status: "off" }
  | { status: "sold_out" }
  | {
      status: "added"
      template_slug: string
      slot_id: string
      time: string
      colour: AfterDarkColour
    }

/**
 * Appends tomorrow's After Dark filler slot when tomorrow is an After Dark day
 * and IS2393 has a colour in stock. `readStock` returns null when the product
 * is missing or unpublished (treated as sold out).
 */
export async function addAfterDarkSlot(args: {
  planId: string
  planDate: string
  env: Record<string, string | undefined>
  readStock: () => Promise<AfterDarkStock | null>
  addFillerSlot: (input: {
    plan_id: string
    template_slug: string
    scheduled_at: Date
  }) => Promise<{ slot_id: string }>
}): Promise<AddAfterDarkSlotResult> {
  const day = resolveAfterDarkForDate(args.planDate, args.env)
  if (!day) return { status: "off" }

  const stock = await args.readStock()
  const colour = stock ? chooseAfterDarkColour(day.turn, stock) : null
  if (!colour) return { status: "sold_out" }

  const template_slug = AFTERDARK_TEMPLATES[colour]
  const { slot_id } = await args.addFillerSlot({
    plan_id: args.planId,
    template_slug,
    scheduled_at: new Date(`${args.planDate}T${day.scheduledTime}:00+04:00`),
  })
  return { status: "added", template_slug, slot_id, time: day.scheduledTime, colour }
}

/** Slots with no product that need a manual swap; filler slots don't count. */
export function countNeedsSwap(
  slots: Array<{ product_id: string | null; metadata?: unknown }>,
): number {
  return slots.filter((s) => !s.product_id && !hasForcedTemplate(s.metadata)).length
}

/**
 * A planned After Dark slot posts only while its Mauritius date is still an
 * After Dark day under the current env. Emptying STORIES_AFTERDARK_FROM,
 * moving it later or shifting it by a day cancels a story already planned.
 * A slot whose date can't be read never auto-posts.
 */
export function shouldSkipAfterDarkPublish(
  metadata: unknown,
  scheduledAt: unknown,
  env: Record<string, string | undefined>,
): boolean {
  if (!isAfterDarkSlot(metadata)) return false
  if (!(scheduledAt instanceof Date) && typeof scheduledAt !== "string") return true
  const at = new Date(scheduledAt)
  if (!Number.isFinite(at.getTime())) return true
  return resolveAfterDarkForDate(mauritiusToday(at), env) == null
}

/**
 * The plan job's result for the After Dark slot, as the "Plan ready" message
 * shows it. `error` = the step threw (stock read, slot insert): logged, never
 * blocks the plan, and said out loud so a missing story is never silent.
 */
export type AfterDarkPlanResult = AddAfterDarkSlotResult | { status: "error"; message: string }

export function afterDarkTelegramLine(result: AfterDarkPlanResult): string | null {
  switch (result.status) {
    case "added":
      return `🔒 After Dark story at ${result.time} (${result.colour})`
    case "sold_out":
      return "🔒 After Dark story skipped: IS2393 sold out"
    case "error":
      return `⚠️ After Dark story not added: ${result.message}`
    default:
      return null
  }
}
