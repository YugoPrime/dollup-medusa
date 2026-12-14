/**
 * Website Sunday story (spec 2026-12-14 §6): a non-product "website-sunday"
 * filler slot every Sunday morning, posted to IG + FB like the other stories.
 *
 * One switch with the offer itself: the story runs only while
 * WEBSITE_SUNDAY_FROM is set (see website-sunday.ts), so it can never
 * advertise a 10% that is off.
 *   STORIES_SUNDAY_TIME — HH:mm Mauritius time (default "09:00")
 */
import { websiteSundayFrom } from "./website-sunday"

export const SUNDAY_STORY_TEMPLATE = "website-sunday"

type Env = Record<string, string | undefined>

const DEFAULT_TIME = "09:00"
const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/

function isSunday(planDate: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(planDate)
  if (!m) return false
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay() === 0
}

export function resolveSundayStoryForDate(planDate: string, env: Env): { scheduledTime: string } | null {
  const from = websiteSundayFrom(env)
  if (from == null) return null
  if (!isSunday(planDate)) return null
  if (planDate < from) return null // both YYYY-MM-DD: string order = date order
  const rawTime = env.STORIES_SUNDAY_TIME?.trim() ?? ""
  return { scheduledTime: HH_MM.test(rawTime) ? rawTime : DEFAULT_TIME }
}

export type AddSundayStoryResult = { status: "off" } | { status: "added"; slot_id: string; time: string }

export async function addSundayStorySlot(args: {
  planId: string
  planDate: string
  env: Env
  addFillerSlot: (input: { plan_id: string; template_slug: string; scheduled_at: Date }) => Promise<{
    slot_id: string
  }>
}): Promise<AddSundayStoryResult> {
  const day = resolveSundayStoryForDate(args.planDate, args.env)
  if (!day) return { status: "off" }
  const { slot_id } = await args.addFillerSlot({
    plan_id: args.planId,
    template_slug: SUNDAY_STORY_TEMPLATE,
    scheduled_at: new Date(`${args.planDate}T${day.scheduledTime}:00+04:00`),
  })
  return { status: "added", slot_id, time: day.scheduledTime }
}

/** The offer's off switch also stops a Sunday story that was already planned. */
export function shouldSkipSundayPublish(metadata: unknown, env: Env): boolean {
  if (!metadata || typeof metadata !== "object") return false
  const slug = (metadata as Record<string, unknown>).forced_template_slug
  return slug === SUNDAY_STORY_TEMPLATE && websiteSundayFrom(env) == null
}

export type SundayPlanResult = AddSundayStoryResult | { status: "error"; message: string }

export function sundayTelegramLine(result: SundayPlanResult): string | null {
  switch (result.status) {
    case "added":
      return `🛍️ Website Sunday story at ${result.time}`
    case "error":
      return `⚠️ Website Sunday story not added: ${result.message}`
    default:
      return null
  }
}
