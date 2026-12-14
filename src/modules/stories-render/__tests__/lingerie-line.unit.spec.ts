import {
  AFTERDARK_LINE_FIT_CHARS,
  AFTERDARK_LINE_MAX_CHARS,
  LINGERIE_CATEGORY_ID,
  lingerieLineProblem,
  withLingerieLine,
} from "../lingerie-line"
import type { PickedRender } from "../picker"
import type { ProductSnapshot } from "../../stories/snapshot"

const LINE = "Psst… our 18+ After Dark collection is in stock · DM us"
const PAJAMAS = "pcat_01KN5D9T7WN0556BHH2HTWR8VN"

function picked(slug: string, text: Record<string, string> = {}): PickedRender {
  return { template_slug: slug, slot_inputs: { product_front: "https://r2/a.jpg" }, text_overrides: { ...text } }
}

function snap(category_ids: string[]): ProductSnapshot {
  return {
    name: "Lace Babydoll Lingerie",
    handle: "lace-babydoll",
    price_mur: 750,
    compare_at_price_mur: null,
    variants_in_stock: [],
    variant_in_stock_count: 1,
    is_new_arrival: false,
    picked_at: "2026-12-13T00:00:00.000Z",
    category_ids,
  }
}

describe("withLingerieLine", () => {
  it("the line fits the 70-character guard", () => {
    expect([...LINE].length).toBeLessThanOrEqual(AFTERDARK_LINE_MAX_CHARS)
    expect(AFTERDARK_LINE_MAX_CHARS).toBe(70)
  })

  it("lingerie gets the line", () => {
    const r = withLingerieLine(picked("product-1color"), snap([LINGERIE_CATEGORY_ID]), LINE)
    expect(r!.text_overrides.afterdark_line).toBe(LINE)
  })

  it("keeps the pick's own overrides and inputs", () => {
    const r = withLingerieLine(picked("on-sale", { price: "Rs.600" }), snap([LINGERIE_CATEGORY_ID]), LINE)!
    expect(r.template_slug).toBe("on-sale")
    expect(r.slot_inputs).toEqual({ product_front: "https://r2/a.jpg" })
    expect(r.text_overrides).toEqual({ price: "Rs.600", afterdark_line: LINE })
  })

  // Rahvi 14 Dec (look B): the Naughty List gets the band too; its template
  // hides the advent line while the band shows, so the advent line is still sent.
  it("a Naughty List pick gets the line and keeps its advent line", () => {
    const advent = "Advent door 20 is open today on dollupboutique.com"
    for (const slug of ["xmas-list", "xmas-list-blush", "xmas-list-duo", "xmas-list-duo-blush"]) {
      const r = withLingerieLine(picked(slug, { advent_line: advent }), snap([LINGERIE_CATEGORY_ID]), LINE)!
      expect(r.text_overrides).toEqual({ advent_line: advent, afterdark_line: LINE })
    }
  })

  it("no line for a dress, Pajamas, a blank or too-long line", () => {
    expect(withLingerieLine(picked("product-1color"), snap(["pcat_dresses"]), LINE)!.text_overrides).not.toHaveProperty("afterdark_line")
    expect(withLingerieLine(picked("product-1color"), snap([PAJAMAS]), LINE)!.text_overrides).not.toHaveProperty("afterdark_line")
    expect(withLingerieLine(picked("product-1color"), snap([LINGERIE_CATEGORY_ID]), "   ")!.text_overrides).not.toHaveProperty("afterdark_line")
    expect(withLingerieLine(picked("product-1color"), snap([LINGERIE_CATEGORY_ID]), undefined)!.text_overrides).not.toHaveProperty("afterdark_line")
    expect(withLingerieLine(picked("product-1color"), snap([LINGERIE_CATEGORY_ID]), "x".repeat(71))!.text_overrides).not.toHaveProperty("afterdark_line")
    expect(withLingerieLine(null, snap([LINGERIE_CATEGORY_ID]), LINE)).toBeNull()
  })

  it("a snapshot stored without categories gets no line", () => {
    const s = { ...snap([]), category_ids: undefined }
    expect(withLingerieLine(picked("product-1color"), s, LINE)!.text_overrides).not.toHaveProperty("afterdark_line")
  })

  it("the line is trimmed", () => {
    const r = withLingerieLine(picked("product-1color"), snap([LINGERIE_CATEGORY_ID]), `  ${LINE} `)
    expect(r!.text_overrides.afterdark_line).toBe(LINE)
  })

  // Measured in headless Chrome 150 at 34px Inter with 40px side padding:
  // sentence-case text fits up to ~60 characters on the one-line band;
  // past that it runs off the edge and is cut (white-space: nowrap).
  it("a line too long for the one-line band is dropped (61-70 characters)", () => {
    expect(AFTERDARK_LINE_FIT_CHARS).toBe(60)
    const sixtyOne = "Psst… our 18+ After Dark collection is in stock now · DM us!!"
    expect([...sixtyOne].length).toBe(61)
    expect(withLingerieLine(picked("product-1color"), snap([LINGERIE_CATEGORY_ID]), sixtyOne)!.text_overrides).not.toHaveProperty("afterdark_line")
    const sixty = "Psst… our 18+ After Dark collection is in stock now · DM us!"
    expect([...sixty].length).toBe(60)
    expect(withLingerieLine(picked("product-1color"), snap([LINGERIE_CATEGORY_ID]), sixty)!.text_overrides.afterdark_line).toBe(sixty)
  })
})

describe("lingerieLineProblem", () => {
  it("no problem when the line is unset, blank or fits", () => {
    expect(lingerieLineProblem(undefined)).toBeNull()
    expect(lingerieLineProblem("  ")).toBeNull()
    expect(lingerieLineProblem(LINE)).toBeNull()
  })

  it("names the length when the line is too long for the band", () => {
    expect(lingerieLineProblem("x".repeat(66))).toBe(
      "STORIES_LINGERIE_LINE is 66 characters; the band fits 60, so lingerie stories show no line",
    )
  })
})
