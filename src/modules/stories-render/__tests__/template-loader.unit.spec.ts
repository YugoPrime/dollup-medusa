import { describe, expect, it } from "@jest/globals"
import path from "node:path"

import { listTemplates, loadTemplate } from "../template-loader"

const TEMPLATES_ROOT = path.resolve(__dirname, "../../../story-templates")
const FIXTURES_ROOT = path.resolve(__dirname, "__fixtures__")

describe("template-loader", () => {
  it("loads in-stock-hero meta with correct shape", async () => {
    const meta = await loadTemplate("in-stock-hero", TEMPLATES_ROOT)
    expect(meta.slug).toBe("in-stock-hero")
    expect(meta.category).toBe("single-product")
    expect(meta.slots).toHaveLength(1)
    expect(meta.slots[0].id).toBe("hero")
    expect(meta.slots[0].required).toBe(true)
  })

  it("throws TemplateNotFoundError for unknown slug", async () => {
    await expect(loadTemplate("does-not-exist", TEMPLATES_ROOT)).rejects.toThrow(
      /Template not found/,
    )
  })

  it("rejects template with malformed meta.json", async () => {
    await expect(loadTemplate("_malformed_for_test", FIXTURES_ROOT)).rejects.toThrow(
      /Template not found|meta\.json invalid/,
    )
  })

  it("lists all templates excluding private folders", async () => {
    // 2026-05-25: round-1 palette variants added — product-1color,
    // product-1color-featured, new-drop-arch, product-2colors each cloned
    // into -blush / -cream / -sage / -coral siblings (16 new folders).
    // 2026-05-30: editorial 1-color (split-thirds-editorial, receipt-tag-1color,
    // framed-gallery-1color), 2-color-front swipe-through-2color, and back
    // template cardflip-front-back added.
    // 2026-05-31: diagonal-2color-wipe removed (off-brand).
    // 2026-11-20: Christmas 2026 — advent-* (pre-rendered advent stories) and
    // xmas-* (collection30 dresses, 1–25 Dec) added.
    // 2026-12-02: full-screen Christmas dress looks (xmas-frame / -tag / -card,
    // each with a -duo) added.
    // 2026-12-13: After Dark "Do not disturb" stories (afterdark-dnd-red/-black).
    // 2026-12-14: Website Sunday story (website-sunday), every Sunday 09:00.
    // 2026-12-23: four more After Dark stories (afterdark-cuffs-*, -makeup-*,
    // -games-ticket-*, -phone-chat).
    // 2026-12-30: big-photo beach looks (beach-tide, beach-glow); the small
    // postcard pair stays for stories already planned with it.
    // 2026-12-30: color-mood-rail-v2 (back photo first, no repeated colour);
    // color-mood-rail stays for stories already planned with it.
    const slugs = (await listTemplates(TEMPLATES_ROOT)).map((template) => template.slug)
    expect(slugs).toEqual([
      "advent-door",
      "advent-finale",
      "advent-launch",
      "advent-teaser",
      "afterdark-cuffs-black",
      "afterdark-cuffs-pink",
      "afterdark-cuffs-purple",
      "afterdark-cuffs-red",
      "afterdark-dnd-black",
      "afterdark-dnd-red",
      "afterdark-games-ticket-a",
      "afterdark-games-ticket-b",
      "afterdark-makeup-bullet",
      "afterdark-makeup-lipstick",
      "afterdark-phone-chat",
      "beach-duo",
      "beach-duo-sunset",
      "beach-glow",
      "beach-postcard",
      "beach-postcard-sunset",
      "beach-tide",
      "bigprice-cutout-hero",
      "cardflip-front-back",
      "color-mood-rail",
      "color-mood-rail-v2",
      "customer-review",
      "cutout-spotlight",
      "cutout-spotlight-v2",
      "editorial-cover-hero",
      "filmstrip-multiframe",
      "framed-gallery-1color",
      "how-to-order",
      "in-stock-hero",
      "in-stock-hero-blush",
      "in-stock-hero-cream",
      "just-arrived-editorial",
      "lifestyle-overlay",
      "lookbook-spread-back",
      "many-photos",
      "new-arrival",
      "new-drop-arch",
      "new-drop-arch-blush",
      "new-drop-arch-coral",
      "new-drop-arch-cream",
      "new-drop-arch-sage",
      "on-sale",
      "party-edit",
      "party-edit-champagne",
      "party-edit-duo",
      "party-edit-duo-champagne",
      "product-1color",
      "product-1color-blush",
      "product-1color-coral",
      "product-1color-cream",
      "product-1color-featured",
      "product-1color-featured-blush",
      "product-1color-featured-coral",
      "product-1color-featured-cream",
      "product-1color-featured-sage",
      "product-1color-sage",
      "product-2colors",
      "product-2colors-blush",
      "product-2colors-coral",
      "product-2colors-cream",
      "product-2colors-front",
      "product-2colors-sage",
      "product-3colors",
      "receipt-tag-1color",
      "split-thirds-editorial",
      "swipe-through-2color",
      "website-sunday",
      "xmas-bauble",
      "xmas-bauble-cream",
      "xmas-card",
      "xmas-card-duo",
      "xmas-frame",
      "xmas-frame-duo",
      "xmas-list",
      "xmas-list-blush",
      "xmas-list-duo",
      "xmas-list-duo-blush",
      "xmas-tag",
      "xmas-tag-duo",
      "xmas-two-gifts",
      "xmas-two-gifts-cream",
    ])
  })
})

