import { resolveRotationStart } from "../grid-planner"

describe("resolveRotationStart", () => {
  const rows = [
    { post_date: "2026-11-02", metadata: { rotation_category: "dresses" } },
    { post_date: "2026-11-03", metadata: { rotation_category: "lingerie" } },
    { post_date: "2026-11-05", metadata: null },
  ]

  it("returns the category of the latest row before the date", () => {
    expect(resolveRotationStart(rows, "2026-11-04")).toBe("lingerie")
  })

  it("returns null when that row has no category (next is dresses)", () => {
    expect(resolveRotationStart(rows, "2026-11-06")).toBeNull()
  })

  it("returns null with no earlier rows", () => {
    expect(resolveRotationStart([], "2026-11-01")).toBeNull()
  })

  it("ignores rows on or after the date, whatever their order", () => {
    const shuffled = [rows[2], rows[0], rows[1]]
    expect(resolveRotationStart(shuffled, "2026-11-03")).toBe("dresses")
  })
})

import type { ProductLike } from "../../modules/stories/snapshot"
import { chooseGridForDate, type GridContext } from "../grid-planner"

function product(id: string, tags: string[] = ["collection30"]): ProductLike {
  return {
    id,
    title: id,
    handle: id,
    created_at: "2026-01-01T00:00:00Z",
    tags,
    variants: [
      {
        id: `${id}_v`,
        inventory_quantity: 2,
        prices: [{ amount: 100000, currency_code: "mur" }],
        options: { color: "Red", size: "M" },
      },
    ],
  }
}

function ctx(over: Partial<GridContext> = {}): GridContext {
  return {
    history: [],
    candidatesByKey: { dresses: [product("d1")], lingerie: [product("l1")], beachwear: [product("b1")] },
    settings: { focus_tag: "collection30", focus_until: "2027-02-28", collection_boost: 3, collection_boost_days: 14 },
    dedupDays: 30,
    ...over,
  }
}

const NOW = Date.parse("2026-11-03T10:00:00Z")

describe("chooseGridForDate", () => {
  it("continues the rotation from the latest earlier post", () => {
    const c = ctx({ history: [{ post_date: "2026-11-03", product_id: "dX", status: "posted", metadata: { rotation_category: "dresses" } }] })
    expect(chooseGridForDate(c, "2026-11-04", new Set(), NOW)).toEqual({ product: expect.objectContaining({ id: "l1" }), rotation: "lingerie" })
  })

  it("moves to the next category when the due one has nothing", () => {
    const c = ctx({ candidatesByKey: { dresses: [], lingerie: [product("l1")], beachwear: [product("b1")] } })
    expect(chooseGridForDate(c, "2026-11-04", new Set(), NOW)?.rotation).toBe("lingerie")
  })

  it("never picks an excluded product (e.g. in that day's stories)", () => {
    const c = ctx({ candidatesByKey: { dresses: [product("d1")], lingerie: [product("l1")], beachwear: [] } })
    expect(chooseGridForDate(c, "2026-11-04", new Set(["d1"]), NOW)?.product.id).toBe("l1")
  })

  it("treats a product planned later in the week as recently posted", () => {
    const c = ctx({
      candidatesByKey: { dresses: [product("fA"), product("fB")], lingerie: [], beachwear: [] },
      history: [
        { post_date: "2026-10-20", product_id: "fA", status: "posted", metadata: { rotation_category: "dresses" } },
        { post_date: "2026-10-25", product_id: "fB", status: "posted", metadata: { rotation_category: "dresses" } },
        { post_date: "2026-11-06", product_id: "fA", status: "planned", metadata: { rotation_category: "dresses" } },
      ],
    })
    expect(chooseGridForDate(c, "2026-11-04", new Set(), NOW)?.product.id).toBe("fB")
  })

  it("returns null when no category has anything", () => {
    const c = ctx({ candidatesByKey: { dresses: [], lingerie: [], beachwear: [] } })
    expect(chooseGridForDate(c, "2026-11-04", new Set(), NOW)).toBeNull()
  })
})

import type { MedusaContainer } from "@medusajs/framework/types"
import { GRID_BREAK_SKIP_REASON, planUpcomingGridPosts, skipGridPostOnBreakDay } from "../grid-planner"

// Holiday break (31 Dec – 13 Jan): no grid post, and rows planned before the
// deploy are marked skipped so the Feed Planner shows the days as empty.
describe("grid post during the holiday break", () => {
  function fakeScope(rows: Record<string, { id: string; status: string }>) {
    const feed = {
      findByDate: jest.fn(async (date: string) => rows[date] ?? null),
      markSkipped: jest.fn(async () => {}),
      createPlanned: jest.fn(),
    }
    return { scope: { resolve: () => feed } as unknown as MedusaContainer, feed }
  }

  it("a break day: a planned row is marked skipped, a posted one is left alone", async () => {
    const { scope, feed } = fakeScope({
      "2027-01-02": { id: "fp_1", status: "planned" },
      "2027-01-03": { id: "fp_2", status: "posted" },
    })
    expect(await skipGridPostOnBreakDay(scope, "2027-01-02", {})).toBe(true)
    expect(await skipGridPostOnBreakDay(scope, "2027-01-03", {})).toBe(true)
    expect(feed.markSkipped).toHaveBeenCalledTimes(1)
    expect(feed.markSkipped).toHaveBeenCalledWith("fp_1", GRID_BREAK_SKIP_REASON)
  })

  it("a normal day: nothing read, nothing touched", async () => {
    const { scope, feed } = fakeScope({ "2026-12-30": { id: "fp_3", status: "planned" } })
    expect(await skipGridPostOnBreakDay(scope, "2026-12-30", {})).toBe(false)
    expect(feed.findByDate).not.toHaveBeenCalled()
    expect(feed.markSkipped).not.toHaveBeenCalled()
  })

  it("planning plans nothing on break days and clears rows planned before the deploy", async () => {
    const { scope, feed } = fakeScope({ "2027-01-02": { id: "fp_1", status: "planned" } })
    await expect(planUpcomingGridPosts({ scope, today: "2026-12-31", days: 3 })).resolves.toEqual({
      planned: [],
      empty: [],
    })
    expect(feed.createPlanned).not.toHaveBeenCalled()
    expect(feed.markSkipped).toHaveBeenCalledWith("fp_1", GRID_BREAK_SKIP_REASON)
  })
})
