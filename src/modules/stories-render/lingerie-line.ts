import type { ProductSnapshot } from "../stories/snapshot"
import type { PickedRender } from "./picker"

/**
 * The After Dark line on lingerie stories (spec 2026-12-13-after-dark-story).
 * Lingerie's only child category is Pajamas, which gets no line, so the rule
 * is the Lingerie category itself (snapshots hold a product's own categories).
 */
export const LINGERIE_CATEGORY_ID = "pcat_01KN5D9SVBWPSN8PB20JJFVDKF"

/**
 * Same as the templates' `afterdark_line` max_chars. The renderer refuses a
 * value over max_chars (permanent failure), so a longer line is dropped here
 * and the story renders without it.
 */
export const AFTERDARK_LINE_MAX_CHARS = 70

/**
 * Adds the `afterdark_line` text override to a lingerie pick. No line for
 * other categories, for Naughty List picks (`xmas-list*` keep their advent
 * line until 25 Dec), or when the line is unset, blank or too long.
 */
export function withLingerieLine(
  picked: PickedRender | null,
  snapshot: ProductSnapshot,
  line: string | undefined,
): PickedRender | null {
  if (!picked) return picked
  const text = (line ?? "").trim()
  if (!text || [...text].length > AFTERDARK_LINE_MAX_CHARS) return picked
  if (!(snapshot.category_ids ?? []).includes(LINGERIE_CATEGORY_ID)) return picked
  if (picked.template_slug.startsWith("xmas-list")) return picked
  return { ...picked, text_overrides: { ...picked.text_overrides, afterdark_line: text } }
}
