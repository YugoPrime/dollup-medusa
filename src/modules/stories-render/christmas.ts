import { mauritiusToday } from "../../lib/mauritius-date"
import type { ProductSnapshot } from "../stories/snapshot"

/**
 * Christmas 2026 for Doll Up's daily stories (spec:
 * docs/superpowers/specs/2026-11-20-christmas-stories-design.md §6). From 1 to
 * 25 December (MU plan date), a collection30 piece in Dresses gets a Christmas
 * template. Next year is a change to this constant.
 */
export const CHRISTMAS_2026 = {
  from: "2026-12-01",
  until: "2026-12-25",
  tag: "collection30",
  categoryId: "pcat_01KN5D9SQPS6KZE3V48DZNNZ5A",
} as const

/**
 * The three full-screen looks for a Christmas dress (spec:
 * docs/superpowers/specs/2026-12-02-xmas-fullscreen-rotation-design.md; they
 * replaced xmas-bauble / xmas-two-gifts on 2 Dec). Each look has a plain
 * version (photo 1 → photo 2, or the front alone, 7 s) and a duo (colour A →
 * colour B → back, 8 s). The picker rotates the look; the photos decide the
 * version.
 */
export const XMAS_LOOKS = [
  { plain: "xmas-frame", duo: "xmas-frame-duo" },
  { plain: "xmas-tag", duo: "xmas-tag-duo" },
  { plain: "xmas-card", duo: "xmas-card-duo" },
] as const

export type XmasLook = (typeof XMAS_LOOKS)[number]

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * The looks in the day's order: the first look moves on by one each day of the
 * month (1 Dec frame, 2 Dec tag, 3 Dec card, 4 Dec frame…), so with about two
 * dress stories a day all three show equally over a week. An unreadable date
 * keeps the plain order.
 */
export function xmasLooksFor(planDate: string): XmasLook[] {
  const day = ISO_DATE.test(planDate) ? Number(planDate.slice(8, 10)) : 1
  const n = XMAS_LOOKS.length
  const start = (((day - 1) % n) + n) % n
  return [...XMAS_LOOKS.slice(start), ...XMAS_LOOKS.slice(0, start)]
}

/** True for a `YYYY-MM-DD` plan date from 1 to 25 December 2026 inclusive. */
export function isChristmasDate(planDate?: string): boolean {
  if (!planDate || !ISO_DATE.test(planDate)) return false
  return planDate >= CHRISTMAS_2026.from && planDate <= CHRISTMAS_2026.until
}

/**
 * The MU plan date (`YYYY-MM-DD`) of a slot's `scheduled_at`, for pickTemplate's
 * context. Undefined when the time is missing or unreadable, so a caller never
 * throws and the slot simply keeps the normal designs.
 */
export function planDateOf(scheduledAt: unknown): string | undefined {
  if (!(scheduledAt instanceof Date) && typeof scheduledAt !== "string") return undefined
  const d = new Date(scheduledAt)
  return Number.isFinite(d.getTime()) ? mauritiusToday(d) : undefined
}

/**
 * The Christmas date, the collection30 tag and the Dresses category, all three.
 * A snapshot stored before tags and categories were kept has neither, so it
 * keeps the normal designs.
 */
export function isChristmasPiece(snapshot: ProductSnapshot, planDate?: string): boolean {
  if (!isChristmasDate(planDate)) return false
  return (
    (snapshot.tags ?? []).includes(CHRISTMAS_2026.tag) &&
    (snapshot.category_ids ?? []).includes(CHRISTMAS_2026.categoryId)
  )
}

/**
 * The line under a Christmas story. 1–24 Dec points at that day's advent door
 * (the door number is the day of the month); any other date, i.e. 25 Dec,
 * wishes a merry Christmas. Never names the offer.
 */
export function adventLineFor(planDate: string): string {
  // "2026-12-": the year and month of CHRISTMAS_2026.from
  if (ISO_DATE.test(planDate) && planDate.startsWith(CHRISTMAS_2026.from.slice(0, 8))) {
    const day = Number(planDate.slice(8, 10))
    if (day >= 1 && day <= 24) return `Advent door ${day} is open today on dollupboutique.com`
  }
  return "Merry Christmas from Doll Up"
}

// ---------------------------------------------------------------------------
// Part 2 (spec: docs/superpowers/specs/2026-11-20-christmas-stories-part2-design.md):
// lingerie "The Naughty List", beachwear "Beach day", and "The Party Edit" for
// dresses tagged `party`. Category ids were read from the live catalogue on
// 2026-11-20. A snapshot's category_ids are the product's own categories, not
// their parents, so a rule lists every category it accepts.
// ---------------------------------------------------------------------------

/** Lingerie only: its child Pajamas (pcat_01KN5D9T7WN0556BHH2HTWR8VN) is left out on purpose. */
export const NAUGHTY_2026 = {
  from: "2026-12-01",
  until: "2026-12-25",
  tag: "collection30",
  categoryIds: ["pcat_01KN5D9SVBWPSN8PB20JJFVDKF"],
} as const

/** Beachwear and its children: Bikini Sets, Cover-Ups, One-Pieces. Runs to the end of summer. */
export const BEACH_2026 = {
  from: "2026-12-01",
  until: "2027-02-28",
  tag: "collection30",
  categoryIds: [
    "pcat_01KN5D9SJ4EV30MDR4MAR804Y7",
    "pcat_01KN5D9SN8MZ77P0PP1AV7GD6C",
    "pcat_01KN5D9SRVSV1WG52GFKS63Q4X",
    "pcat_01KN5D9T0TQS96W0TBQDEP9WSP",
  ],
} as const

/** Any dress tagged `party`, from any batch. No end date: removing the tag stops it for a piece. */
export const PARTY_EDIT = {
  from: "2026-12-01",
  tag: "party",
  categoryIds: [CHRISTMAS_2026.categoryId],
} as const

/** Base slug first, tint second; the picker takes the least used. */
export const LIST_ONE_ROTATION = ["xmas-list", "xmas-list-blush"] as const
export const LIST_TWO_ROTATION = ["xmas-list-duo", "xmas-list-duo-blush"] as const
// 2026-12-30: the two big-photo looks (Tide: whole photo, a wave brings the
// back; Golden hour: full screen, sunlight brings the back) replaced
// beach-postcard / beach-postcard-sunset, whose photo was a small card.
export const BEACH_ONE_ROTATION = ["beach-tide", "beach-glow"] as const
export const BEACH_TWO_ROTATION = ["beach-duo", "beach-duo-sunset"] as const
export const PARTY_ONE_ROTATION = ["party-edit", "party-edit-champagne"] as const
export const PARTY_TWO_ROTATION = ["party-edit-duo", "party-edit-duo-champagne"] as const

type SeasonRule = { from: string; until?: string; tag: string; categoryIds: readonly string[] }

/**
 * The plan date is inside the rule's dates, and the piece has the rule's tag and
 * one of its categories. A snapshot stored before tags and categories were kept
 * has neither, so it keeps the normal designs.
 */
function matchesRule(rule: SeasonRule, snapshot: ProductSnapshot, planDate?: string): boolean {
  if (!planDate || !ISO_DATE.test(planDate)) return false
  if (planDate < rule.from || (rule.until !== undefined && planDate > rule.until)) return false
  const ids = snapshot.category_ids ?? []
  // `party` is typed by hand in the admin, often on a phone: "Party" or a stray space still counts
  const tags = (snapshot.tags ?? []).map((t) => t.trim().toLowerCase())
  return tags.includes(rule.tag) && rule.categoryIds.some((id) => ids.includes(id))
}

export function isNaughtyPiece(snapshot: ProductSnapshot, planDate?: string): boolean {
  return matchesRule(NAUGHTY_2026, snapshot, planDate)
}

export function isBeachPiece(snapshot: ProductSnapshot, planDate?: string): boolean {
  return matchesRule(BEACH_2026, snapshot, planDate)
}

export function isPartyPiece(snapshot: ProductSnapshot, planDate?: string): boolean {
  return matchesRule(PARTY_EDIT, snapshot, planDate)
}

/** The small line above "beach day": Christmas words until 25 Dec, summer words after. */
export function beachKickerFor(planDate: string): string {
  return isChristmasDate(planDate) ? "Christmas is a" : "Every day is a"
}

/**
 * The line under a beachwear story's button. adventLineFor answers "Merry
 * Christmas" for every date outside 1–24 Dec, so it is only asked on a
 * Christmas date; after 25 Dec the story says where the new pieces are.
 */
export function beachLineFor(planDate: string): string {
  return isChristmasDate(planDate) ? adventLineFor(planDate) : "New in at dollupboutique.com"
}

/** The line under a Party Edit story's button: the advent line in December, else where to order. */
export function partyLineFor(planDate: string): string {
  return isChristmasDate(planDate) ? adventLineFor(planDate) : "Order on dollupboutique.com"
}
