import type { ProductSnapshot } from "../stories/snapshot"
import type { PickedRender } from "./picker"

/**
 * The After Dark line on lingerie stories (spec 2026-12-13-after-dark-story).
 * Lingerie's only child category is Pajamas, which gets no line, so the rule
 * is the Lingerie category itself (snapshots hold a product's own categories).
 */
export const LINGERIE_CATEGORY_ID = "pcat_01KN5D9SVBWPSN8PB20JJFVDKF"

/**
 * The templates' `afterdark_line` max_chars. The renderer refuses a value over
 * max_chars (permanent failure), so nothing longer may ever reach it.
 */
export const AFTERDARK_LINE_MAX_CHARS = 70

/**
 * What fits on the one-line band (`white-space: nowrap`, 34px Inter, 1000px
 * of text room): ~60 sentence-case characters, measured in headless Chrome.
 * A longer line would run off the edge and be cut, so it is dropped instead,
 * and the daily "Plan ready" message says why (`lingerieLineProblem`).
 * ALL CAPS is wider: 55 capitals already don't fit.
 */
export const AFTERDARK_LINE_FIT_CHARS = 60

/** Why the configured line can't be shown, or null when it is fine or unset. */
export function lingerieLineProblem(line: string | undefined): string | null {
  const text = (line ?? "").trim()
  if (!text) return null
  const length = [...text].length
  if (length <= AFTERDARK_LINE_FIT_CHARS) return null
  return `STORIES_LINGERIE_LINE is ${length} characters; the band fits ${AFTERDARK_LINE_FIT_CHARS}, so lingerie stories show no line`
}

/**
 * Adds the `afterdark_line` text override to a lingerie pick. No line for
 * other categories, or when the line is unset, blank or too long for the band.
 * Naughty List picks (`xmas-list*`) get it too (Rahvi 14 Dec, look B): their
 * templates hide the advent line while the band shows, so they keep sending it.
 */
export function withLingerieLine(
  picked: PickedRender | null,
  snapshot: ProductSnapshot,
  line: string | undefined,
): PickedRender | null {
  if (!picked) return picked
  const text = (line ?? "").trim()
  if (!text || lingerieLineProblem(text)) return picked
  if (!(snapshot.category_ids ?? []).includes(LINGERIE_CATEGORY_ID)) return picked
  return { ...picked, text_overrides: { ...picked.text_overrides, afterdark_line: text } }
}
