import fs from "node:fs"
import path from "node:path"

import { AFTERDARK_STORIES } from "../../../lib/afterdark-story"

// The door story's two looks, by colour (the other stories: afterdark-more-templates).
const AFTERDARK_TEMPLATES = Object.fromEntries(
  AFTERDARK_STORIES.find((story) => story.key === "door")!.variants.map((v) => [v.label, v.template]),
) as Record<"red" | "black", string>

// The two After Dark "Do not disturb" templates (spec 2026-12-13 §5.1). Forced
// filler slots render with empty inputs, so the template embeds everything:
// no slots, no text overrides, the set as a sibling set.webp.
const ROOT = path.resolve(__dirname, "../../../story-templates")
const STRINGS = [
  "Do not disturb",
  "After Dark",
  "is in stock",
  "18+",
  "DM us for details",
  "Discreet delivery · plain parcel",
]
const NAMES: Record<string, string> = {
  red: "After Dark · Do not disturb (red)",
  black: "After Dark · Do not disturb (black)",
}

describe("After Dark templates", () => {
  it.each(Object.entries(AFTERDARK_TEMPLATES))("%s: meta.json is a slot-less ops story", (colour, slug) => {
    const meta = JSON.parse(fs.readFileSync(path.join(ROOT, slug, "meta.json"), "utf8"))
    expect(meta).toEqual({
      slug,
      name: NAMES[colour],
      category: "ops",
      duration_seconds: 7,
      wave: 1,
      slots: [],
      text_overrides: [],
    })
  })

  it.each(Object.values(AFTERDARK_TEMPLATES))("%s: index.html carries the copy and the set", (slug) => {
    const html = fs.readFileSync(path.join(ROOT, slug, "index.html"), "utf8")
    for (const s of STRINGS) expect(html).toContain(s)
    expect(html).toContain('src="set.webp"')
    expect(html).not.toMatch(/IS2574/i)
  })

  it.each(Object.values(AFTERDARK_TEMPLATES))("%s: set.webp exists and is under 400 KB", (slug) => {
    const size = fs.statSync(path.join(ROOT, slug, "set.webp")).size
    expect(size).toBeGreaterThan(0)
    expect(size).toBeLessThan(400 * 1024)
  })

  it("both colours share one layout (only set.webp differs)", () => {
    const read = (slug: string) => fs.readFileSync(path.join(ROOT, slug, "index.html"), "utf8")
    expect(read(AFTERDARK_TEMPLATES.red)).toBe(read(AFTERDARK_TEMPLATES.black))
  })
})
