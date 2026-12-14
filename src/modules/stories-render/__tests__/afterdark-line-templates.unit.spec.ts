import fs from "node:fs"
import path from "node:path"

// Every normal product template a lingerie piece can get carries the optional
// After Dark band (spec 2026-12-13-after-dark-story-design.md §5.3). The
// renderer silently drops a text override a template doesn't declare, so a new
// product template without it would quietly lose the line: this test fails.
const ROOT = path.resolve(__dirname, "../../../story-templates")
const EXCLUDED_PREFIXES = ["_", "advent-", "xmas-", "beach-", "party-", "afterdark-"]
const EXCLUDED = new Set(["how-to-order", "customer-review", "website-sunday"])
const ELEMENT = '<p class="ad-line"><span data-hf-text="afterdark_line"></span></p>'

const slugs = fs
  .readdirSync(ROOT, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .filter((n) => !EXCLUDED.has(n) && !EXCLUDED_PREFIXES.some((p) => n.startsWith(p)))
  .sort()

// Rahvi 14 Dec (look B): the Naughty List lingerie designs carry the band too,
// and hide their advent line while it shows. Line off = no band = advent line back.
const NAUGHTY_LIST = ["xmas-list", "xmas-list-blush", "xmas-list-duo", "xmas-list-duo-blush"]
const HIDE_ADVENT = "#root:has(> .ad-line > span:not(:empty)) .advf { display: none; }"

describe("After Dark band on the Naughty List", () => {
  it.each(NAUGHTY_LIST)("%s hides its advent line only while the band has text", (slug) => {
    const css = fs.readFileSync(path.join(ROOT, slug, "styles.css"), "utf8")
    expect(css).toContain(HIDE_ADVENT)
  })
})

describe("After Dark band on product templates", () => {
  it("walks exactly the 42 product templates", () => {
    expect(slugs).toHaveLength(42)
  })

  const withBand = [...slugs, ...NAUGHTY_LIST]

  it.each(withBand)("%s declares afterdark_line in meta.json", (slug) => {
    const meta = JSON.parse(fs.readFileSync(path.join(ROOT, slug, "meta.json"), "utf8")) as {
      text_overrides: Array<{ id: string; default: string; max_chars: number }>
    }
    expect(meta.text_overrides.filter((t) => t.id === "afterdark_line")).toEqual([
      { id: "afterdark_line", default: "", max_chars: 70 },
    ])
  })

  it.each(withBand)("%s links the band style and ends #root with the band", (slug) => {
    const html = fs.readFileSync(path.join(ROOT, slug, "index.html"), "utf8").replace(/\r\n/g, "\n")
    expect(html).toContain('<link rel="stylesheet" href="../_brand/afterdark-line.css" />')
    const root = html.indexOf('id="root"')
    const band = html.indexOf(ELEMENT)
    expect(root).toBeGreaterThan(-1)
    expect(band).toBeGreaterThan(root)
    // Last child of #root: only #root's closing tag between the band and </body>.
    const after = html.slice(band + ELEMENT.length, html.indexOf("</body>"))
    expect(after).toMatch(/^\s*<\/div>\s*$/)
  })
})
