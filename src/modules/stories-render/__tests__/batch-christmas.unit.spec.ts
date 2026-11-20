import { describe, expect, it } from "@jest/globals"

import { planBatchSlots, type StorySlotRow } from "../batch"

describe("planBatchSlots on a December day", () => {
  it("gives a collection30 dress a Christmas template (the plan date comes from scheduled_at)", () => {
    const slot = {
      id: "stslot_X",
      plan_id: "stplan_X",
      slot_index: 0,
      scheduled_at: new Date("2026-12-03T05:00:00.000Z"), // 09:00 MU, 3 Dec
      posted_at: null,
      metadata: {},
      product_snapshot: {
        name: "Velvet Long-Sleeve Dress",
        handle: "velvet-long-sleeve-dress",
        price_mur: 1100,
        compare_at_price_mur: null,
        variants_in_stock: [
          {
            id: "var_1",
            sku: "IS2474-S-G",
            color: "green",
            color_code: null,
            sizes: ["S", "M", "L"],
            image_urls: ["https://r2/IS2474.jpg", "https://r2/IS2474-b.jpg"],
          },
        ],
        variant_in_stock_count: 1,
        is_new_arrival: false,
        picked_at: "2026-12-02T14:00:00.000Z",
        tags: ["collection30"],
        category_ids: ["pcat_01KN5D9SQPS6KZE3V48DZNNZ5A"],
      },
    } as unknown as StorySlotRow

    const [plan] = planBatchSlots([slot], { force: false })
    expect("picked" in plan && plan.picked.template_slug.startsWith("xmas-")).toBe(true)
  })
})
