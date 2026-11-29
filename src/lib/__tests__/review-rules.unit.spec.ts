import {
  displayName,
  isAdminAutoLine,
  isAskable,
  isNonWebsiteOrder,
  newReviewToken,
  orderKind,
  productKind,
  requestStatus,
  reviewDueDate,
  reviewLink,
  storefrontBase,
  wordsPoints,
} from "../review-rules"

const cat = (handle: string, parent?: string) => ({ handle, parent_category: parent ? { handle: parent } : null })
const dress = { categories: [cat("dresses", "clothing")] }
const pj = { categories: [cat("pajamas", "lingerie")] }
const ad = { categories: [cat("intimates", "women")] }

describe("isAdminAutoLine", () => {
  const line = (title: string, product_id: string | null = null) => ({ title, product_id })

  it("matches the lines dollup-admin appends to DM orders", () => {
    // admin-order-lines.ts: DELIVERY_LINE_RE /^Delivery\s—/, DISCOUNT_TITLE, ADJUSTMENT_TITLE;
    // legacy delivery lines were `Delivery — ${deliveryMethod}...`.
    expect(isAdminAutoLine(line("Discount"))).toBe(true)
    expect(isAdminAutoLine(line("Adjustment"))).toBe(true)
    expect(isAdminAutoLine(line("Delivery — Home Delivery"))).toBe(true)
    expect(isAdminAutoLine(line("Delivery — Express Postage (Rs 200)"))).toBe(true)
  })

  it("never hides a product line or a real custom line", () => {
    expect(isAdminAutoLine(line("Discount", "prod_x"))).toBe(false)
    expect(isAdminAutoLine(line("Delivery — Home Delivery", "prod_x"))).toBe(false)
    expect(isAdminAutoLine(line("Delivery bag"))).toBe(false)
    expect(isAdminAutoLine(line("Discounted scarf"))).toBe(false)
    expect(isAdminAutoLine(line("discount"))).toBe(false)
    expect(isAdminAutoLine(line("Hem alteration for Mrs X"))).toBe(false)
    expect(isAdminAutoLine({ title: null, product_id: null })).toBe(false)
  })
})

describe("review rules", () => {
  it("classifies products", () => {
    expect(productKind(dress)).toBe("photo")
    expect(productKind(pj)).toBe("words")
    expect(productKind({ categories: [cat("essentials", "accessories")] })).toBe("words")
    expect(productKind(ad)).toBe("private")
    expect(productKind({ categories: [cat("toys", "women")] })).toBe("private")
    expect(productKind({ ...dress, metadata: { unlisted: true } })).toBe("private")
    expect(productKind(null)).toBeNull()
  })
  it("most private item decides the order kind", () => {
    expect(orderKind([dress, pj])).toBe("words")
    expect(orderKind([dress, ad, pj])).toBe("private")
    expect(orderKind([dress, null])).toBe("photo")
    expect(orderKind([null])).toBe("words")
  })
  it("words points by kind", () => {
    expect([wordsPoints("photo"), wordsPoints("words"), wordsPoints("private")]).toEqual([25, 50, 50])
  })
  it("due date", () => {
    const o = (meta: Record<string, unknown>, created = "2026-11-20T08:00:00Z") =>
      ({ status: "pending", created_at: created, metadata: meta })
    expect(reviewDueDate(o({ delivery_method: "Home Delivery", delivery_date: "2026-11-25" }))).toBe("2026-11-27")
    expect(reviewDueDate(o({ delivery_method: "Postage", delivery_date: "2026-11-25" }))).toBe("2026-11-30")
    expect(reviewDueDate(o({ delivery_method: "Rodrigues Postage", delivery_date: "2026-11-25" }))).toBe("2026-11-30")
    // 21:30 UTC on 20 Nov is 01:30 on 21 Nov in Mauritius
    expect(reviewDueDate(o({ delivery_method: "Pick Up", delivery_date: "" }, "2026-11-20T21:30:00Z"))).toBe("2026-11-23")
    expect(reviewDueDate(o({ delivery_method: "Home Delivery", delivery_date: "2026-11-25", point_of_sale: "DailyRelief" }))).toBeNull()
    expect(reviewDueDate(o({ delivery_method: "Courier X", delivery_date: "2026-11-25" }))).toBeNull()
  })
  it("tolerates malformed dates", () => {
    const o = (date: string, created = "2026-11-20T08:00:00Z") =>
      ({ status: "pending", created_at: created, metadata: { delivery_method: "Home Delivery", delivery_date: date } })
    expect(reviewDueDate(o("tbd"))).toBe("2026-11-22")
    expect(reviewDueDate(o("25/11/2026"))).toBe("2026-11-22")
    expect(reviewDueDate(o("2026-11-25T10:00"))).toBe("2026-11-22")
    expect(reviewDueDate(o("", "not a date"))).toBeNull()
    expect(isAskable(o("", "not a date"), "2026-11-27")).toBe(false)
  })
  it("askable window", () => {
    const due = (d: string, extra: Record<string, unknown> = {}, status = "pending") =>
      ({ status, created_at: "2026-10-01T08:00:00Z", metadata: { delivery_method: "Home Delivery", delivery_date: d, ...extra } })
    expect(isAskable(due("2026-11-25"), "2026-11-27")).toBe(true) // due today
    expect(isAskable(due("2026-11-26"), "2026-11-27")).toBe(false) // due tomorrow
    expect(isAskable(due("2026-10-26"), "2026-11-27")).toBe(true) // due 2026-10-28 = 30 days ago
    expect(isAskable(due("2026-10-25"), "2026-11-27")).toBe(false) // 31 days ago
    expect(isAskable(due("2026-11-25", {}, "canceled"), "2026-11-27")).toBe(false)
    expect(isAskable(due("2026-11-25", { exchanged_from: "order_x" }), "2026-11-27")).toBe(false)
  })
  it("display name, token, link, status, website test", () => {
    expect(displayName("Anisha", "Ramdoo", "photo")).toBe("Anisha R.")
    expect(displayName("Anisha", null, "words")).toBe("Anisha")
    expect(displayName("Anisha", "Ramdoo", "private")).toBe("Verified buyer")
    expect(displayName(null, null, "photo")).toBe("Verified buyer")
    const t = newReviewToken()
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(newReviewToken()).not.toBe(t)
    expect(reviewLink("abc")).toBe("https://dollupboutique.com/review/abc") // STOREFRONT_URL unset in test env
    const prev = process.env.STOREFRONT_URL
    try {
      process.env.STOREFRONT_URL = "https://shop.example.com//"
      expect(reviewLink("abc")).toBe("https://shop.example.com/review/abc")
      expect(storefrontBase()).toBe("https://shop.example.com")
    } finally {
      if (prev === undefined) delete process.env.STOREFRONT_URL
      else process.env.STOREFRONT_URL = prev
    }
    const now = new Date("2026-11-29T08:00:00Z")
    expect(requestStatus({ used_at: null, expires_at: new Date("2026-12-01") }, now)).toBe("open")
    expect(requestStatus({ used_at: now, expires_at: new Date("2026-12-01") }, now)).toBe("used")
    expect(requestStatus({ used_at: null, expires_at: new Date("2026-11-28") }, now)).toBe("expired")
    expect(isNonWebsiteOrder({ source: "dm_admin" })).toBe(true)
    expect(isNonWebsiteOrder({ source: "hermes" })).toBe(true)
    expect(isNonWebsiteOrder({ cart_type: "instock" })).toBe(false)
    expect(isNonWebsiteOrder(null)).toBe(false)
  })
})
