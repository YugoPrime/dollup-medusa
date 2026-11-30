import {
  collectCategoryAndDescendants,
  createMedusaProductSource,
  isSocialExcluded,
  toProductLike,
} from "../product-source"

const SAMPLE = {
  id: "prod_1",
  title: "Black Bikini",
  handle: "is2290",
  created_at: "2026-05-01T00:00:00Z",
  metadata: null,
  images: [
    { url: "https://r2.example/products/is2290/is2290-white-front.jpg" },
  ],
  variants: [
    {
      id: "var_1",
      sku: "IS2290-WHITE-M",
      title: "White / M",
      manage_inventory: true,
      inventory_items: [
        {
          required_quantity: 1,
          inventory: { location_levels: [{ stocked_quantity: 5, reserved_quantity: 0 }] },
        },
      ],
      options: [
        { value: "White", option: { title: "Color" } },
        { value: "M", option: { title: "Size" } },
      ],
      calculated_price: { calculated_amount: 1100, currency_code: "mur" },
    },
  ],
}

describe("collectCategoryAndDescendants", () => {
  // Mirrors the live Doll Up tree: "Beachwear" parent with Bikini Sets /
  // Cover-Ups / One-Pieces children, plus an unrelated branch.
  const CATS = [
    { id: "beachwear", parent_category_id: null },
    { id: "bikini-sets", parent_category_id: "beachwear" },
    { id: "cover-ups", parent_category_id: "beachwear" },
    { id: "one-pieces", parent_category_id: "beachwear" },
    { id: "string-bikinis", parent_category_id: "bikini-sets" }, // grandchild
    { id: "dresses", parent_category_id: null },
    { id: "two-piece-outfits", parent_category_id: "clothing" },
    { id: "clothing", parent_category_id: null },
  ]

  it("returns the root plus all descendants (recursively)", () => {
    expect(collectCategoryAndDescendants(CATS, "beachwear").sort()).toEqual(
      ["beachwear", "bikini-sets", "cover-ups", "one-pieces", "string-bikinis"].sort(),
    )
  })

  it("includes deep grandchildren", () => {
    expect(collectCategoryAndDescendants(CATS, "bikini-sets").sort()).toEqual(
      ["bikini-sets", "string-bikinis"].sort(),
    )
  })

  it("returns just the root for a leaf category", () => {
    expect(collectCategoryAndDescendants(CATS, "dresses")).toEqual(["dresses"])
  })

  it("returns just the root id when the category isn't in the list", () => {
    expect(collectCategoryAndDescendants(CATS, "unknown")).toEqual(["unknown"])
  })

  it("does not cross into unrelated branches", () => {
    const out = collectCategoryAndDescendants(CATS, "beachwear")
    expect(out).not.toContain("two-piece-outfits")
    expect(out).not.toContain("dresses")
  })

  it("never infinite-loops on a cyclic parent reference", () => {
    const cyclic = [
      { id: "a", parent_category_id: "b" },
      { id: "b", parent_category_id: "a" },
    ]
    const out = collectCategoryAndDescendants(cyclic, "a").sort()
    expect(out).toEqual(["a", "b"])
  })
})

describe("toProductLike", () => {
  it("includes product.images on every variant by default", () => {
    const out = toProductLike(SAMPLE)
    expect(out.variants[0].images).toEqual([
      { url: "https://r2.example/products/is2290/is2290-white-front.jpg" },
    ])
  })

  it("appends product.metadata.cutout_image_url to every variant when present", () => {
    const withCutout = {
      ...SAMPLE,
      metadata: {
        cutout_image_url: "https://r2.example/products/is2290/IS2290-white-cutout.png",
      },
    }
    const out = toProductLike(withCutout)
    expect(out.variants[0].images).toEqual([
      { url: "https://r2.example/products/is2290/is2290-white-front.jpg" },
      { url: "https://r2.example/products/is2290/IS2290-white-cutout.png" },
    ])
  })

  it("ignores cutout_image_url when it's not a non-empty string", () => {
    const cases = [
      null,
      undefined,
      "",
      42,
      { url: "x" },
    ]
    for (const v of cases) {
      const out = toProductLike({ ...SAMPLE, metadata: { cutout_image_url: v } })
      expect(out.variants[0].images).toHaveLength(1)
    }
  })

  it("propagates the cutout URL across all variants in a multi-variant product", () => {
    const multi = {
      ...SAMPLE,
      metadata: {
        cutout_image_url: "https://r2.example/IS2290-cutout.png",
      },
      variants: [
        { ...SAMPLE.variants[0], id: "v1" },
        { ...SAMPLE.variants[0], id: "v2" },
      ],
    }
    const out = toProductLike(multi)
    for (const v of out.variants) {
      expect(v.images).toContainEqual({
        url: "https://r2.example/IS2290-cutout.png",
      })
    }
  })

  it("preserves order: original product images first, cutout appended last (matters for snapshot/picker fallback rules)", () => {
    const withMany = {
      ...SAMPLE,
      images: [
        { url: "https://r2/a.jpg" },
        { url: "https://r2/b.jpg" },
      ],
      metadata: { cutout_image_url: "https://r2/x-cutout.png" },
    }
    const out = toProductLike(withMany)
    expect(out.variants[0].images.map((i) => i.url)).toEqual([
      "https://r2/a.jpg",
      "https://r2/b.jpg",
      "https://r2/x-cutout.png",
    ])
  })

  it("partitions product images per variant by the color token in the filename", () => {
    // Regression: before this fix, every variant received the full product
    // image list — the slot detail page showed every red and black image
    // under BOTH the RED and BLACK color rows, and the picker's 2-color
    // template grabbed two red fronts instead of one red + one black.
    const twoColors = {
      id: "prod_is1070",
      title: "Mesh Sensual Lingerie Set",
      handle: "is1070",
      created_at: "2026-05-01T00:00:00Z",
      metadata: null,
      images: [
        { url: "https://r2/is1070/is1070-s-red-front.png" },
        { url: "https://r2/is1070/is1070-s-red-back.png" },
        { url: "https://r2/is1070/is1070-s-red-real.jpg" },
        { url: "https://r2/is1070/is1070-s-black-front.png" },
        { url: "https://r2/is1070/is1070-s-black-back.png" },
      ],
      variants: [
        {
          id: "v_red",
          sku: "IS1070-S-Red",
          title: "S / Red",
          manage_inventory: true,
          inventory_items: [
            {
              required_quantity: 1,
              inventory: {
                location_levels: [{ stocked_quantity: 2, reserved_quantity: 0 }],
              },
            },
          ],
          options: [
            { value: "Red", option: { title: "Color" } },
            { value: "S", option: { title: "Size" } },
          ],
          calculated_price: { calculated_amount: 950, currency_code: "mur" },
        },
        {
          id: "v_black",
          sku: "IS1070-S-Black",
          title: "S / Black",
          manage_inventory: true,
          inventory_items: [
            {
              required_quantity: 1,
              inventory: {
                location_levels: [{ stocked_quantity: 1, reserved_quantity: 0 }],
              },
            },
          ],
          options: [
            { value: "Black", option: { title: "Color" } },
            { value: "S", option: { title: "Size" } },
          ],
          calculated_price: { calculated_amount: 950, currency_code: "mur" },
        },
      ],
    }
    const out = toProductLike(twoColors)
    expect(out.variants[0].images.map((i) => i.url)).toEqual([
      "https://r2/is1070/is1070-s-red-front.png",
      "https://r2/is1070/is1070-s-red-back.png",
      "https://r2/is1070/is1070-s-red-real.jpg",
    ])
    expect(out.variants[1].images.map((i) => i.url)).toEqual([
      "https://r2/is1070/is1070-s-black-front.png",
      "https://r2/is1070/is1070-s-black-back.png",
    ])
  })

  describe("two-word colours", () => {
    // The sourcing uploader (lib/sourcing/r2-upload.ts) lower-cases file names
    // and turns spaces into "_": "IS2478-light brown.jpg" is stored as
    // "is2478-light_brown.jpg". Seen on collection30 (IS2450, IS2478, IS2480).
    const variant = (id: string, colour: string) => ({
      id,
      sku: `IS2478-S-${id}`,
      title: `S / ${colour}`,
      manage_inventory: true,
      inventory_items: [
        { required_quantity: 1, inventory: { location_levels: [{ stocked_quantity: 2, reserved_quantity: 0 }] } },
      ],
      options: [
        { value: colour, option: { title: "Color" } },
        { value: "S", option: { title: "Size" } },
      ],
      calculated_price: { calculated_amount: 1100, currency_code: "mur" },
    })
    const product = (images: string[], colours: string[]) => ({
      id: "prod_is2478",
      title: "Ribbed Knit Midi Dress",
      handle: "is2478",
      created_at: "2026-11-25T00:00:00Z",
      metadata: null,
      images: images.map((url) => ({ url })),
      variants: colours.map((c, i) => variant(`v${i}`, c)),
    })

    it("matches the uploader's light_brown file names to 'Light Brown'", () => {
      const out = toProductLike(
        product(
          [
            "https://cdn/sourcing/d/f7/is2478-dark_brown.jpg",
            "https://cdn/sourcing/d/6b/is2478-light_brown.jpg",
            "https://cdn/products/is2478-light_brown-b.jpg",
          ],
          ["Light Brown", "Dark Brown"],
        ),
      )
      expect(out.variants[0].images.map((i) => i.url)).toEqual([
        "https://cdn/sourcing/d/6b/is2478-light_brown.jpg",
        "https://cdn/products/is2478-light_brown-b.jpg",
      ])
      expect(out.variants[1].images.map((i) => i.url)).toEqual(["https://cdn/sourcing/d/f7/is2478-dark_brown.jpg"])
    })

    it("matches a file name that kept its space, URL-encoded", () => {
      const out = toProductLike(
        product(["https://cdn/IS2478-light%20brown.jpg", "https://cdn/IS2478-dark%20brown.jpg"], ["Light Brown", "Dark Brown"]),
      )
      expect(out.variants[0].images.map((i) => i.url)).toEqual(["https://cdn/IS2478-light%20brown.jpg"])
    })

    it("never gives 'Red' the photos of 'Rose Red'", () => {
      const out = toProductLike(
        product(["https://cdn/is2450-rose_red.jpg", "https://cdn/is2450-red.jpg"], ["Red", "Rose Red"]),
      )
      expect(out.variants[0].images.map((i) => i.url)).toEqual(["https://cdn/is2450-red.jpg"])
      expect(out.variants[1].images.map((i) => i.url)).toEqual(["https://cdn/is2450-rose_red.jpg"])
    })
  })

  it("falls back to the full image list when the variant's color isn't found in any filename", () => {
    // Older products that pre-date the color-encoded filename convention
    // shouldn't lose all images — the picker would skip the slot. Falling
    // back to the unpartitioned list keeps them working.
    const legacy = {
      ...SAMPLE,
      images: [
        { url: "https://r2/legacy/no-color-in-name.jpg" },
        { url: "https://r2/legacy/another.jpg" },
      ],
    }
    const out = toProductLike(legacy)
    expect(out.variants[0].images.map((i) => i.url)).toEqual([
      "https://r2/legacy/no-color-in-name.jpg",
      "https://r2/legacy/another.jpg",
    ])
  })
})

describe("isSocialExcluded", () => {
  it("excludes a product in Toys even when it is also in Lingerie", () => {
    expect(
      isSocialExcluded({ categories: [{ handle: "lingerie" }, { handle: "toys" }], metadata: null }),
    ).toBe(true)
  })

  it("excludes After Dark, unlisted and no_social", () => {
    expect(isSocialExcluded({ categories: [{ handle: "intimates" }] })).toBe(true)
    expect(isSocialExcluded({ categories: [{ handle: "dresses" }], metadata: { unlisted: true } })).toBe(true)
    expect(isSocialExcluded({ categories: [{ handle: "dresses" }], metadata: { no_social: true } })).toBe(true)
  })

  it("keeps a normal dress, and no_social:false", () => {
    expect(isSocialExcluded({ categories: [{ handle: "dresses" }], metadata: { no_social: false } })).toBe(false)
  })
})

describe("toProductLike tags and categories", () => {
  it("maps tag values and category ids", () => {
    const p = toProductLike({
      id: "p1",
      title: "T",
      handle: "is1",
      tags: [{ value: "collection30" }],
      categories: [{ id: "pcat_a", handle: "dresses" }],
      images: [],
      variants: [],
    })
    expect(p.tags).toEqual(["collection30"])
    expect(p.category_ids).toEqual(["pcat_a"])
  })

  it("defaults both to empty arrays", () => {
    const p = toProductLike({ id: "p2", title: "T", handle: "is2", images: [], variants: [] })
    expect(p.tags).toEqual([])
    expect(p.category_ids).toEqual([])
  })
})

describe("createMedusaProductSource pricing", () => {
  it("prices variants with the Mauritius region (a currency-only context returns the full price during a sale)", async () => {
    const graph = jest.fn(async (args: { entity: string }) =>
      args.entity === "region" ? { data: [{ id: "reg_mu" }] } : { data: [] },
    )
    const source = createMedusaProductSource({ resolve: () => ({ graph }) })

    await source({})

    const productCall = graph.mock.calls.find(([args]) => args.entity === "product")
    expect(productCall).toBeDefined()
    expect((productCall![0] as any).context.variants.calculated_price).toMatchObject({
      region_id: "reg_mu",
      currency_code: "mur",
    })
  })
})
