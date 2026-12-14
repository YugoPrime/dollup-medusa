import fs from "node:fs"
import path from "node:path"

import { SUNDAY_STORY_TEMPLATE } from "../../../lib/sunday-story"

// The Website Sunday story (spec 2026-12-14 §6, look 1 "Champagne ticket",
// picked by Rahvi 14 Dec). A forced filler slot renders with empty inputs, so
// the template carries every word itself: no slots, no text overrides.
const ROOT = path.resolve(__dirname, "../../../story-templates")
const DIR = path.join(ROOT, SUNDAY_STORY_TEMPLATE)
const STRINGS = [
  "Doll Up Boutique",
  "Every Sunday",
  "Website",
  "Sunday",
  "10%",
  "off your whole order",
  "Today only, on",
  "dollupboutique.com",
  "Website orders only · toys not included",
]

describe("website-sunday story template", () => {
  it("meta.json is a slot-less ops story", () => {
    const meta = JSON.parse(fs.readFileSync(path.join(DIR, "meta.json"), "utf8"))
    expect(meta).toEqual({
      slug: "website-sunday",
      name: "Website Sunday · 10% off",
      category: "ops",
      duration_seconds: 7,
      wave: 1,
      slots: [],
      text_overrides: [],
    })
  })

  it("index.html carries every word and the 7 s composition", () => {
    const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8")
    for (const s of STRINGS) expect(html).toContain(s)
    expect(html).toContain('data-duration="7"')
    expect(html).toContain('href="../_brand/tokens.css"')
    expect(html).not.toMatch(/data-hf-text/)
  })

  it("never uses the word edit (house rule)", () => {
    const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8")
    expect(html).not.toMatch(/\bedit\b/i)
  })

  it("has a preview image under 400 KB", () => {
    const size = fs.statSync(path.join(DIR, "preview.jpg")).size
    expect(size).toBeGreaterThan(0)
    expect(size).toBeLessThan(400 * 1024)
  })
})
