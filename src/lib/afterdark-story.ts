/**
 * After Dark story: a discreet 18+ story appended to the plan every 2nd day as
 * a non-product filler slot. Five stories take turns (since 23 Dec 2026), each
 * with its own templates and its own stock rule:
 *   door    "Do not disturb" hanger    IS2393, red or black
 *   cuffs   "Soft on the inside."      IS2554, one colour shown; the story says
 *                                      "4 colours in stock", so it needs all four
 *   makeup  "Not every lipstick…"      IS2415, else the bullet IS2414
 *   games   "Admit two" ticket         IS2260 + IS1966, else IS2260 + IS2546 Drunk Desires
 *   phone   text thread, no product    any app-controlled toy
 * A story with nothing to show leaves the rotation until its stock is back.
 * Never IS2574 (its photo shows explicit toys).
 *
 * Configuration is env-var-driven, like the weekly filler (stories-filler.ts):
 *   STORIES_AFTERDARK_FROM    — YYYY-MM-DD Mauritius date of the first story.
 *                               Empty/missing/invalid = off. Runs on FROM,
 *                               FROM+2, FROM+4… Emptying or moving it also
 *                               cancels a story already planned for a date
 *                               that is no longer an After Dark day.
 *   STORIES_AFTERDARK_TIME    — HH:mm scheduled time (default "21:30")
 *   STORIES_AFTERDARK_STORIES — optional comma list of the stories to keep
 *                               (door,cuffs,makeup,games,phone). Empty or no
 *                               valid name = all five.
 */

import { mauritiusToday } from "./mauritius-date"
import { isBreakStoryDay } from "./shop-break"

export type AfterDarkStoryKey = "door" | "cuffs" | "makeup" | "games" | "phone"

/** Units in stock for one product: in total and per colour (lowercased option value). */
export type AfterDarkProductStock = { total: number; colours: Record<string, number> }
/** Keyed by product handle. A missing or unpublished product has no entry. */
export type AfterDarkStock = Record<string, AfterDarkProductStock>

/** One thing a look shows or promises. No colour = any variant of the product. */
type AfterDarkNeed = { handle: string; colour?: string }

export type AfterDarkVariant = {
  /** Shown in the "Plan ready" message; empty when it says nothing useful. */
  label: string
  template: string
  /** Every one of these must be in stock… */
  all?: AfterDarkNeed[]
  /** …and at least one of these. */
  any?: AfterDarkNeed[]
}

export type AfterDarkStory = {
  key: AfterDarkStoryKey
  /** "turns": the looks take turns. "first": always the first look in stock. */
  order: "turns" | "first"
  variants: AfterDarkVariant[]
}

const CUFF_COLOURS = ["black", "pink", "purple", "red"]
const ALL_CUFFS: AfterDarkNeed[] = CUFF_COLOURS.map((colour) => ({ handle: "is2554", colour }))
/** The toys driven from the phone app; the phone story shows none of them. */
const APP_TOYS = ["is2533", "is2539", "is2540", "is2541", "is2556", "is2557"]

/** In rotation order. */
export const AFTERDARK_STORIES: AfterDarkStory[] = [
  {
    key: "door",
    order: "turns",
    variants: [
      { label: "red", template: "afterdark-dnd-red", all: [{ handle: "is2393", colour: "red" }] },
      { label: "black", template: "afterdark-dnd-black", all: [{ handle: "is2393", colour: "black" }] },
    ],
  },
  {
    key: "cuffs",
    order: "turns",
    variants: CUFF_COLOURS.map((colour) => ({
      label: colour,
      template: `afterdark-cuffs-${colour}`,
      all: ALL_CUFFS,
    })),
  },
  {
    key: "makeup",
    order: "first",
    variants: [
      { label: "lipstick", template: "afterdark-makeup-lipstick", all: [{ handle: "is2415" }] },
      { label: "bullet", template: "afterdark-makeup-bullet", all: [{ handle: "is2414" }] },
    ],
  },
  {
    key: "games",
    order: "first",
    variants: [
      { label: "", template: "afterdark-games-ticket-a", all: [{ handle: "is2260" }, { handle: "is1966" }] },
      {
        label: "",
        template: "afterdark-games-ticket-b",
        all: [{ handle: "is2260" }, { handle: "is2546", colour: "drunk desires" }],
      },
    ],
  },
  {
    key: "phone",
    order: "first",
    variants: [{ label: "", template: "afterdark-phone-chat", any: APP_TOYS.map((handle) => ({ handle })) }],
  },
]

/** Every product the stories look at, for the stock read. */
export const AFTERDARK_HANDLES: string[] = [
  ...new Set(
    AFTERDARK_STORIES.flatMap((story) =>
      story.variants.flatMap((v) => [...(v.all ?? []), ...(v.any ?? [])].map((need) => need.handle)),
    ),
  ),
]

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

/** The stories kept in the rotation (STORIES_AFTERDARK_STORIES), all five by default. */
export function afterDarkStoryKeys(env: Record<string, string | undefined>): AfterDarkStoryKey[] {
  const all = AFTERDARK_STORIES.map((story) => story.key)
  const wanted = new Set((env.STORIES_AFTERDARK_STORIES ?? "").split(",").map((k) => k.trim().toLowerCase()))
  const kept = all.filter((key) => wanted.has(key))
  return kept.length > 0 ? kept : all
}

function needInStock(stock: AfterDarkStock, need: AfterDarkNeed): boolean {
  const product = stock[need.handle]
  if (!product) return false
  return (need.colour ? (product.colours[need.colour] ?? 0) : product.total) > 0
}

function variantInStock(stock: AfterDarkStock, variant: AfterDarkVariant): boolean {
  if (!(variant.all ?? []).every((need) => needInStock(stock, need))) return false
  return !variant.any || variant.any.some((need) => needInStock(stock, need))
}

export type AfterDarkPick = {
  story: AfterDarkStoryKey
  label: string
  template: string
  /** Stories left out of the rotation because nothing of theirs is in stock. */
  soldOut: AfterDarkStoryKey[]
}

/**
 * The story for one After Dark day. The stories that have something in stock
 * take turns in rotation order; inside a "turns" story the looks take turns
 * too, one per round. With only the door kept, that is the old rule: even
 * turn red first, odd turn black first.
 */
export function chooseAfterDarkStory(
  turn: number,
  stock: AfterDarkStock,
  keys: AfterDarkStoryKey[] = AFTERDARK_STORIES.map((story) => story.key),
): AfterDarkPick | null {
  const kept = AFTERDARK_STORIES.filter((story) => keys.includes(story.key))
  const live = kept.filter((story) => story.variants.some((v) => variantInStock(stock, v)))
  if (live.length === 0) return null

  const story = live[turn % live.length]
  const round = Math.floor(turn / live.length)
  const start = story.order === "turns" ? round % story.variants.length : 0
  const looks = [...story.variants.slice(start), ...story.variants.slice(0, start)]
  const variant = looks.find((v) => variantInStock(stock, v))!
  return {
    story: story.key,
    label: variant.label,
    template: variant.template,
    soldOut: kept.filter((s) => !live.includes(s)).map((s) => s.key),
  }
}

const COLOUR_KEYS = new Set(["color", "colour"])

/** One product's stock, in total and per colour, from its story variants. */
export function stockOfProduct(
  variants: Array<{ options: Record<string, string | null | undefined>; inventory_quantity: number }>,
): AfterDarkProductStock {
  const stock: AfterDarkProductStock = { total: 0, colours: {} }
  for (const variant of variants) {
    const units = Math.max(0, Number(variant.inventory_quantity) || 0)
    stock.total += units
    for (const [key, value] of Object.entries(variant.options ?? {})) {
      if (!COLOUR_KEYS.has(key.trim().toLowerCase())) continue
      const colour = String(value ?? "").trim().toLowerCase()
      if (colour) stock.colours[colour] = (stock.colours[colour] ?? 0) + units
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
      story: AfterDarkStoryKey
      label: string
      sold_out: AfterDarkStoryKey[]
    }

/**
 * Appends tomorrow's After Dark filler slot when tomorrow is an After Dark day
 * and a story has something in stock. `readStock` leaves out a product that is
 * missing or unpublished (treated as sold out).
 */
export async function addAfterDarkSlot(args: {
  planId: string
  planDate: string
  env: Record<string, string | undefined>
  readStock: () => Promise<AfterDarkStock>
  addFillerSlot: (input: {
    plan_id: string
    template_slug: string
    scheduled_at: Date
  }) => Promise<{ slot_id: string }>
}): Promise<AddAfterDarkSlotResult> {
  const day = resolveAfterDarkForDate(args.planDate, args.env)
  if (!day) return { status: "off" }

  const stock = await args.readStock()
  const pick = chooseAfterDarkStory(day.turn, stock, afterDarkStoryKeys(args.env))
  if (!pick) return { status: "sold_out" }

  const { slot_id } = await args.addFillerSlot({
    plan_id: args.planId,
    template_slug: pick.template,
    scheduled_at: new Date(`${args.planDate}T${day.scheduledTime}:00+04:00`),
  })
  return {
    status: "added",
    template_slug: pick.template,
    slot_id,
    time: day.scheduledTime,
    story: pick.story,
    label: pick.label,
    sold_out: pick.soldOut,
  }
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
    case "added": {
      const what = result.label ? `${result.story}, ${result.label}` : result.story
      const out = result.sold_out.length > 0 ? ` · no stock for: ${result.sold_out.join(", ")}` : ""
      return `🔒 After Dark story at ${result.time} (${what})${out}`
    }
    case "sold_out":
      return "🔒 After Dark story skipped: no stock for any story"
    case "error":
      return `⚠️ After Dark story not added: ${result.message}`
    default:
      return null
  }
}
