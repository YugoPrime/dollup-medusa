import { slotsToClearOnRegenerate } from "../filler-keep"

describe("slotsToClearOnRegenerate", () => {
  it("regenerate keeps unposted filler slots and clears the rest", () => {
    const slots = [
      { id: "a", posted_at: null, category_id: "cat_dress", metadata: {} },
      { id: "b", posted_at: null, category_id: "__filler__", metadata: { forced_template_slug: "afterdark-dnd-red" } },
      { id: "c", posted_at: null, category_id: "__announcement__", metadata: {} },
      { id: "d", posted_at: new Date(), category_id: "cat_dress", metadata: {} },
    ]
    expect(slotsToClearOnRegenerate(slots).map((s) => s.id)).toEqual(["a", "c"])
  })

  it("a __filler__ slot without a forced template is cleared", () => {
    const slots = [{ id: "x", posted_at: null, category_id: "__filler__", metadata: null }]
    expect(slotsToClearOnRegenerate(slots).map((s) => s.id)).toEqual(["x"])
  })
})
