import fs from "node:fs"
import path from "node:path"

import { AFTERDARK_STORIES } from "../../../lib/afterdark-story"

// The four After Dark stories added on 23 Dec 2026 (cuffs, makeup, games, phone).
// Like the door story they are forced filler slots, rendered with empty inputs:
// no slots, no text overrides, every word and picture in the template folder.
const ROOT = path.resolve(__dirname, "../../../story-templates")
const SHARED = [
  "After Dark",
  "18+",
  "DM us for details",
  "Discreet delivery · plain parcel",
  'href="../_brand/afterdark-dnd.css"',
  'href="../_brand/afterdark-more.css"',
  'data-duration="7"',
]
const CUFFS = { copy: ["Soft on", "the inside.", "4 colours in stock"], images: ["cuffs.webp"] }
const TICKET = {
  copy: ["ADMIT TWO", "Date night", "Tonight, your place", "GAMES FOR TWO · 18+", "Card games for two, in stock"],
  images: ["left.webp", "right.webp"],
}
const TEMPLATES: Record<string, { name: string; copy: string[]; images: string[] }> = {
  "afterdark-cuffs-black": { name: "After Dark · Cuffs (black)", ...CUFFS },
  "afterdark-cuffs-pink": { name: "After Dark · Cuffs (pink)", ...CUFFS },
  "afterdark-cuffs-purple": { name: "After Dark · Cuffs (purple)", ...CUFFS },
  "afterdark-cuffs-red": { name: "After Dark · Cuffs (red)", ...CUFFS },
  "afterdark-makeup-lipstick": {
    name: "After Dark · Looks like makeup (lipstick)",
    copy: ["Not every lipstick", "is for your lips.", "Looks like makeup. It isn’t."],
    images: ["item.webp"],
  },
  "afterdark-makeup-bullet": {
    name: "After Dark · Looks like makeup (bullet)",
    copy: ["Hides in your", "makeup bag.", "Looks like makeup. It isn’t."],
    images: ["item.webp"],
  },
  "afterdark-games-ticket-a": { name: "After Dark · Admit two ticket (A)", ...TICKET },
  "afterdark-games-ticket-b": { name: "After Dark · Admit two ticket (B)", ...TICKET },
  "afterdark-phone-chat": {
    name: "After Dark · Phone thread",
    copy: [
      "Just landed. Miss you.",
      "Miss you more. Got your phone?",
      "Always. Why?",
      "Open the app.",
      "After Dark goes",
      "long distance.",
      "Controlled from a phone, anywhere",
    ],
    images: [],
  },
}
const SLUGS = Object.keys(TEMPLATES)
const read = (slug: string, file: string) => fs.readFileSync(path.join(ROOT, slug, file), "utf8")

describe("After Dark templates: cuffs, makeup, games, phone", () => {
  it("covers every template the rotation can pick (the door has its own test)", () => {
    const picked = AFTERDARK_STORIES.filter((story) => story.key !== "door")
      .flatMap((story) => story.variants.map((v) => v.template))
      .sort()
    expect(picked).toEqual([...SLUGS].sort())
  })

  it.each(SLUGS)("%s: meta.json is a slot-less ops story", (slug) => {
    expect(JSON.parse(read(slug, "meta.json"))).toEqual({
      slug,
      name: TEMPLATES[slug].name,
      category: "ops",
      duration_seconds: 7,
      wave: 1,
      slots: [],
      text_overrides: [],
    })
  })

  it.each(SLUGS)("%s: index.html carries its copy and only its own pictures", (slug) => {
    const html = read(slug, "index.html")
    for (const s of [...SHARED, ...TEMPLATES[slug].copy]) expect(html).toContain(s)
    const pictures = [...html.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1])
    expect(pictures).toEqual(TEMPLATES[slug].images)
  })

  it.each(SLUGS)("%s: no product code, no price", (slug) => {
    const html = read(slug, "index.html")
    expect(html).not.toMatch(/\bIS\s?\d{3,4}\b/i)
    expect(html).not.toMatch(/\bRs\b|\bMUR\b/)
  })

  it.each(SLUGS)("%s: pictures exist and are under 400 KB each", (slug) => {
    for (const file of TEMPLATES[slug].images) {
      const size = fs.statSync(path.join(ROOT, slug, file)).size
      expect(size).toBeGreaterThan(0)
      expect(size).toBeLessThan(400 * 1024)
    }
  })

  it.each(SLUGS)("%s: has its preview and its stylesheet", (slug) => {
    expect(fs.statSync(path.join(ROOT, slug, "preview.jpg")).size).toBeGreaterThan(0)
    expect(fs.existsSync(path.join(ROOT, slug, "styles.css"))).toBe(true)
  })

  it("the looks of one story share one layout (only the pictures differ)", () => {
    const cuffs = SLUGS.filter((slug) => slug.startsWith("afterdark-cuffs-")).map((slug) => read(slug, "index.html"))
    expect(new Set(cuffs).size).toBe(1)
    expect(read("afterdark-games-ticket-a", "index.html")).toBe(read("afterdark-games-ticket-b", "index.html"))
  })

  it("the shared stylesheet keeps the motion inside the 7 seconds", () => {
    const css = fs.readFileSync(path.join(ROOT, "_brand", "afterdark-more.css"), "utf8")
    // --am-t1 (first line rises) + .9s (discreet line) + .7s (its rise) must end before 7 s
    const starts = [...css.matchAll(/--am-t1:\s*([\d.]+)s/g)].map((m) => Number(m[1]))
    expect(starts.length).toBeGreaterThanOrEqual(4)
    for (const t1 of starts) expect(t1 + 0.9 + 0.7).toBeLessThan(6)
    const sweeps = [...css.matchAll(/--am-shine:\s*([\d.]+)s/g)].map((m) => Number(m[1]))
    for (const sweep of sweeps) expect(sweep + 0.18 + 1.6).toBeLessThanOrEqual(7)
  })
})
