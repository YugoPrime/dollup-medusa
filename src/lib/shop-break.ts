/**
 * The holiday break, 31 Dec 2026 – 13 Jan 2027, for anything the backend
 * sends a customer or posts (spec docs/superpowers/specs/2026-12-23-holiday-
 * break-design.md in the workspace root):
 *  - the notice runs from 31 Dec 12:00 to 13 Jan 23:59 Mauritius time (the
 *    order email's break box);
 *  - pick-up at Pereybere resumes Wed 13 Jan, and postage orders are posted
 *    that day too (Rahvi, 31 Dec: it was Thu 14 Jan until then). Home delivery
 *    resumes Thu 14 Jan;
 *  - the break story days, 31 Dec to 13 Jan: no After Dark story, no After
 *    Dark line on lingerie stories, no grid post.
 *
 * Mirrors BREAK_NOTICE_FROM, PICKUP_RESUMES_YMD, POSTAGE_RESUMES_LABEL and
 * DELIVERY_RESUMES_YMD in the storefront's src/lib/checkout.ts. If one moves,
 * move the other, or the site and the emails promise different dates.
 *
 * Self-expiring: every caller compares against the live Mauritius clock, so
 * all of it switches off on 14 Jan with no deploy and no env change.
 * To end the break early, set SHOP_BREAK_RESUMES_ON (and, if pick-up or
 * postage move separately, SHOP_BREAK_PICKUP_RESUMES_ON or
 * SHOP_BREAK_POSTAGE_RESUMES_ON) and redeploy, change the storefront
 * constants and redeploy it, and move STORIES_ANNOUNCEMENT_UNTIL.
 */
import { mauritiusToday } from "./mauritius-date"

type Env = Record<string, string | undefined>

/** Notice start: 12:00 on the last half-day. */
const NOTICE_FROM_MS = Date.parse("2026-12-31T12:00:00+04:00")
/** First break story day (no After Dark, no lingerie line, no grid post). */
const FIRST_BREAK_DAY = "2026-12-31"
const DEFAULT_PICKUP_RESUMES_ON = "2027-01-13"
const DEFAULT_POSTAGE_RESUMES_ON = "2027-01-13"
const DEFAULT_RESUMES_ON = "2027-01-14"
const YMD = /^\d{4}-\d{2}-\d{2}$/

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
]

/** True for a real calendar day: "2027-13-01" and "2027-02-30" are not. */
function isRealDay(ymd: string): boolean {
  if (!YMD.test(ymd)) return false
  const [y, m, d] = ymd.split("-").map(Number)
  const at = new Date(Date.UTC(y, m - 1, d))
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d
}

/**
 * An env date, or the default when it is missing, malformed or not a real
 * day. The labels are built for every order email, so a typo here must never
 * throw or reach a customer.
 */
function ymdOverride(raw: string | undefined, fallback: string): string {
  const value = raw?.trim() ?? ""
  return isRealDay(value) ? value : fallback
}

/** The day home delivery restarts, and the last day of the notice plus one. */
export function shopBreakResumesOn(env: Env = process.env): string {
  return ymdOverride(env.SHOP_BREAK_RESUMES_ON, DEFAULT_RESUMES_ON)
}

/** The day pick-up at Pereybere reopens; never later than delivery. */
export function shopBreakPickupResumesOn(env: Env = process.env): string {
  const pickup = ymdOverride(env.SHOP_BREAK_PICKUP_RESUMES_ON, DEFAULT_PICKUP_RESUMES_ON)
  const delivery = shopBreakResumesOn(env)
  return pickup < delivery ? pickup : delivery
}

/** The day postage orders are posted; never later than delivery. */
export function shopBreakPostageResumesOn(env: Env = process.env): string {
  const postage = ymdOverride(env.SHOP_BREAK_POSTAGE_RESUMES_ON, DEFAULT_POSTAGE_RESUMES_ON)
  const delivery = shopBreakResumesOn(env)
  return postage < delivery ? postage : delivery
}

/** True inside the notice window: 31 Dec 12:00 until delivery resumes. */
export function shopBreakActive(now: Date = new Date(), env: Env = process.env): boolean {
  if (now.getTime() < NOTICE_FROM_MS) return false
  return mauritiusToday(now) < shopBreakResumesOn(env)
}

/** True for a MU date (YYYY-MM-DD) from 31 Dec up to the day before delivery resumes. */
export function isBreakStoryDay(ymd: string, env: Env = process.env): boolean {
  if (!YMD.test(ymd)) return false
  return ymd >= FIRST_BREAK_DAY && ymd < shopBreakResumesOn(env)
}

function dateParts(ymd: string): { weekday: string; day: number; month: string } {
  const [y, m, d] = ymd.split("-").map(Number)
  const at = new Date(Date.UTC(y, m - 1, d))
  return { weekday: WEEKDAYS[at.getUTCDay()], day: d, month: MONTHS[m - 1] }
}

function shortLabel(ymd: string): string {
  const { weekday, day, month } = dateParts(ymd)
  return `${weekday.slice(0, 3)} ${day} ${month.slice(0, 3)}`
}

/** "Thu 14 Jan": how the delivery resume date is written to customers. */
export function shopBreakResumesLabel(env: Env = process.env): string {
  return shortLabel(shopBreakResumesOn(env))
}

/** "Wed 13 Jan": how the pick-up resume date is written to customers. */
export function shopBreakPickupResumesLabel(env: Env = process.env): string {
  return shortLabel(shopBreakPickupResumesOn(env))
}

/** "Wed 13 Jan": how the day postage orders are posted is written to customers. */
export function shopBreakPostageResumesLabel(env: Env = process.env): string {
  return shortLabel(shopBreakPostageResumesOn(env))
}

/** "Thursday 14 January", for running text such as the order email. */
export function breakDateLong(ymd: string): string {
  const { weekday, day, month } = dateParts(ymd)
  return `${weekday} ${day} ${month}`
}
