import { describe, expect, it } from "@jest/globals"

import type { ProductSnapshot } from "../../stories/snapshot"
import { CHRISTMAS_2026, XMAS_LOOKS, adventLineFor, isChristmasDate, isChristmasPiece, planDateOf, xmasLooksFor } from "../christmas"

const DRESSES = "pcat_01KN5D9SQPS6KZE3V48DZNNZ5A"

function snap(over: Partial<ProductSnapshot> = {}): ProductSnapshot {
  return {
    name: "Velvet Long-Sleeve Dress",
    handle: "velvet-long-sleeve-dress",
    price_mur: 1100,
    compare_at_price_mur: null,
    variants_in_stock: [],
    variant_in_stock_count: 0,
    is_new_arrival: false,
    picked_at: "2026-12-02T14:00:00.000Z",
    ...over,
  }
}

describe("CHRISTMAS_2026", () => {
  it("covers 1 to 25 December, collection30, Dresses", () => {
    expect(CHRISTMAS_2026).toEqual({ from: "2026-12-01", until: "2026-12-25", tag: "collection30", categoryId: DRESSES })
  })
})

describe("isChristmasDate", () => {
  it.each([
    ["2026-11-30", false],
    ["2026-12-01", true],
    ["2026-12-25", true],
    ["2026-12-26", false],
    [undefined, false],
    ["12/03/2026", false],
  ])("%s → %s", (date, want) => {
    expect(isChristmasDate(date)).toBe(want)
  })
})

describe("adventLineFor", () => {
  it("names the day's advent door from 1 to 24 December", () => {
    expect(adventLineFor("2026-12-07")).toBe("Advent door 7 is open today on dollupboutique.com")
    expect(adventLineFor("2026-12-24")).toBe("Advent door 24 is open today on dollupboutique.com")
  })

  it("wishes a merry Christmas on 25 December", () => {
    expect(adventLineFor("2026-12-25")).toBe("Merry Christmas from Doll Up")
  })
})

describe("planDateOf", () => {
  it("gives the Mauritius date of a slot's scheduled time", () => {
    expect(planDateOf(new Date("2026-11-30T20:30:00.000Z"))).toBe("2026-12-01") // 00:30 MU
    expect(planDateOf("2026-12-03T05:00:00.000Z")).toBe("2026-12-03")
  })

  it("gives undefined for a missing or unreadable time, never throws", () => {
    expect(planDateOf(undefined)).toBeUndefined()
    expect(planDateOf(null)).toBeUndefined()
    expect(planDateOf("not a date")).toBeUndefined()
  })
})

describe("isChristmasPiece", () => {
  const day = "2026-12-03"

  it("is true for a collection30 piece in Dresses", () => {
    expect(isChristmasPiece(snap({ tags: ["collection30"], category_ids: [DRESSES] }), day)).toBe(true)
  })

  it("is false without the collection30 tag", () => {
    expect(isChristmasPiece(snap({ tags: ["collection28"], category_ids: [DRESSES] }), day)).toBe(false)
  })

  it("is false for a collection30 piece outside Dresses", () => {
    expect(isChristmasPiece(snap({ tags: ["collection30"], category_ids: ["pcat_lingerie"] }), day)).toBe(false)
  })

  it("is false when the snapshot has no tags or category ids (stored before the deploy)", () => {
    expect(isChristmasPiece(snap(), day)).toBe(false)
  })

  it("is false outside the Christmas dates", () => {
    expect(isChristmasPiece(snap({ tags: ["collection30"], category_ids: [DRESSES] }), "2026-11-30")).toBe(false)
  })
})

// spec: docs/superpowers/specs/2026-12-02-xmas-fullscreen-rotation-design.md
describe("XMAS_LOOKS and xmasLooksFor", () => {
  const plains = (planDate: string) => xmasLooksFor(planDate).map((look) => look.plain)

  it("pairs each full-screen look's plain version with its duo", () => {
    expect(XMAS_LOOKS).toEqual([
      { plain: "xmas-frame", duo: "xmas-frame-duo" },
      { plain: "xmas-tag", duo: "xmas-tag-duo" },
      { plain: "xmas-card", duo: "xmas-card-duo" },
    ])
  })

  it("moves the day's first look on by one each day of the month", () => {
    expect(plains("2026-12-01")).toEqual(["xmas-frame", "xmas-tag", "xmas-card"])
    expect(plains("2026-12-02")).toEqual(["xmas-tag", "xmas-card", "xmas-frame"])
    expect(plains("2026-12-03")).toEqual(["xmas-card", "xmas-frame", "xmas-tag"])
    expect(plains("2026-12-04")).toEqual(["xmas-frame", "xmas-tag", "xmas-card"])
  })

  it("keeps the plain order for an unreadable date", () => {
    expect(plains("nope")).toEqual(["xmas-frame", "xmas-tag", "xmas-card"])
  })
})
