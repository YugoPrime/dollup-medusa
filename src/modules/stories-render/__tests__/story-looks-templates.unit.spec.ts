import fs from "fs"
import path from "path"

/**
 * Layout rules of the 30 Dec 2026 story looks that keep long text in place.
 * Each one was measured on a rendered story before it was pinned here.
 */

/** The template's stylesheet, comments removed. */
const sheet = (slug: string): string =>
  fs
    .readFileSync(path.join(__dirname, "../../../story-templates", slug, "styles.css"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")

/** The declarations of the one rule whose selector is exactly `selector`. */
function rule(css: string, selector: string): string {
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === selector)
  if (found.length !== 1) throw new Error(`${found.length} rules for "${selector}"`)
  return found[0][2]
}

describe("story looks of 30 Dec 2026: long text stays in place", () => {
  it("beach-tide: the words hang from the foot of the screen, so a two-line name grows the sand upward and the button stays above y 1700", () => {
    // Measured with a 40-character name: fixed at top 1384, the button ran to
    // y 1748 and the sea cut the website line; hung from the foot, the button
    // ends at y 1687 with one line or two.
    const lower = rule(sheet("beach-tide"), ".lower")
    expect(lower).toMatch(/(^|;)\s*bottom:\s*0\s*;/)
    expect(lower).not.toMatch(/(^|;)\s*top:/)
    expect(lower).toMatch(/(^|;)\s*padding:\s*10px 60px 179px\s*;/)
  })

  it("color-mood-rail-v2: the big photo's tag stays inside the photo and goes to two lines when colour and sizes are long", () => {
    // Measured at the limits (18-character colour, 22-character sizes): on
    // one line the tag was 638 px in a 564 px photo and both ends were cut.
    const tag = rule(sheet("color-mood-rail-v2"), ".hero-tag")
    expect(tag).toMatch(/(^|;)\s*max-width:\s*calc\(100% - 28px\)\s*;/)
    expect(tag).toMatch(/(^|;)\s*flex-wrap:\s*wrap\s*;/)
    expect(tag).not.toMatch(/translateX/)
  })
})
