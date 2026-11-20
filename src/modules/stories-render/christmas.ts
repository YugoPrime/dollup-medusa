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

/** Blush and cream tints of each layout; the picker takes the least used. */
export const XMAS_ONE_COLOR_ROTATION = ["xmas-bauble", "xmas-bauble-cream"] as const
export const XMAS_TWO_COLOR_ROTATION = ["xmas-two-gifts", "xmas-two-gifts-cream"] as const

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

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
