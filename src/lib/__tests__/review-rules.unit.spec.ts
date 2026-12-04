import {
  displayName,
  isAdminAutoLine,
  isAskable,
  isJustDelivered,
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
  // Rahvi, 2 Dec 2026: lingerie + a dress = photo link (slots on the dress only).
  it("private wins, then photo, then words", () => {
    expect(orderKind([dress, pj])).toBe("photo")
    expect(orderKind([pj, dress])).toBe("photo")
    expect(orderKind([pj])).toBe("words")
    expect(orderKind([dress, ad, pj])).toBe("private")
    expect(orderKind([pj, ad])).toBe("private")
    expect(orderKind([dress, null])).toBe("photo")
    expect(orderKind([null])).toBe("words")
  })
  it("words points by kind", () => {
    expect([wordsPoints("photo"), wordsPoints("words"), wordsPoints("private")]).toEqual([25, 50, 50])
  })
  // Rahvi, 1 Dec 2026: the ask goes 1 day after we mark the order delivered
  // (the fulfillment), never from the booked date alone.
  type F = { created_at?: string | null; delivered_at?: string | null; canceled_at?: string | null }
  const o = (meta: Record<string, unknown>, fulfillments: F[] = [], created = "2026-11-20T08:00:00Z") =>
    ({ status: "pending", created_at: created, metadata: meta, fulfillments })
  it("due 1 day after the order is marked delivered", () => {
    const delivered25 = [{ created_at: "2026-11-25T06:00:00Z" }]
    expect(reviewDueDate(o({ delivery_method: "Home Delivery", delivery_date: "2026-11-20" }, delivered25))).toBe("2026-11-26")
    expect(reviewDueDate(o({ delivery_method: "My Delivery" }, delivered25))).toBe("2026-11-26")
    expect(reviewDueDate(o({ delivery_method: "Pick Up", delivery_date: "2026-11-20" }, delivered25))).toBe("2026-11-26")
    // Rapido's delivered date wins over when the fulfillment was made.
    expect(reviewDueDate(o({ delivery_method: "Home Delivery" }, [{ created_at: "2026-11-24T06:00:00Z", delivered_at: "2026-11-25T15:00:00Z" }]))).toBe("2026-11-26")
    // 21:30 UTC on 25 Nov is 01:30 on 26 Nov in Mauritius
    expect(reviewDueDate(o({ delivery_method: "Pick Up" }, [{ created_at: "2026-11-25T21:30:00Z" }]))).toBe("2026-11-27")
  })
  it("uses the newest live fulfillment when Medusa returns Date objects", () => {
    // As text, "Wed Nov 25 …" sorts after "Mon Nov 30 …": compare times, not strings.
    const fs = [
      { created_at: new Date("2026-11-30T06:00:00Z") as unknown as string },
      { created_at: new Date("2026-11-25T06:00:00Z") as unknown as string },
    ]
    expect(reviewDueDate(o({ delivery_method: "Pick Up" }, fs))).toBe("2026-12-01")
  })
  it("not delivered yet means not due (a late pickup is never asked)", () => {
    expect(reviewDueDate(o({ delivery_method: "Pick Up", delivery_date: "2026-10-27" }))).toBeNull()
    expect(reviewDueDate(o({ delivery_method: "Home Delivery", delivery_date: "2026-11-25" }, [{ created_at: "2026-11-25T06:00:00Z", canceled_at: "2026-11-25T07:00:00Z" }]))).toBeNull()
  })
  it("manual-only orders (dm_delivered, no fulfillment) count from the booked day", () => {
    expect(reviewDueDate(o({ delivery_method: "Home Delivery", delivery_date: "2026-11-25", dm_delivered: true }))).toBe("2026-11-26")
    expect(reviewDueDate(o({ delivery_method: "Home Delivery", delivery_date: "tbd", dm_delivered: true }))).toBe("2026-11-21")
  })
  // Rahvi, 4 Dec 2026: closing old orders late must not ask for a review.
  it("never asks an order marked delivered more than 7 days after its booked day", () => {
    const marked = (day: string) => [{ created_at: `${day}T06:00:00Z` }]
    // booked 20 Nov: marked 27 Nov (7 days late) still asked, 28 Nov (8 days) never
    expect(reviewDueDate(o({ delivery_method: "Home Delivery", delivery_date: "2026-11-20" }, marked("2026-11-27")))).toBe("2026-11-28")
    expect(reviewDueDate(o({ delivery_method: "Home Delivery", delivery_date: "2026-11-20" }, marked("2026-11-28")))).toBeNull()
    // 4 Dec close-out: booked 30 Oct, marked 4 Dec
    expect(reviewDueDate(o({ delivery_method: "My Delivery", delivery_date: "2026-10-30" }, marked("2026-12-04")))).toBeNull()
    // postage counts from the posting day the same way
    expect(reviewDueDate(o({ delivery_method: "Postage", delivery_date: "2026-11-01" }, marked("2026-11-20")))).toBeNull()
    // no / unreadable booked day: no late rule
    expect(reviewDueDate(o({ delivery_method: "Pick Up" }, marked("2026-12-04")))).toBe("2026-12-05")
    expect(reviewDueDate(o({ delivery_method: "Pick Up", delivery_date: "tbd" }, marked("2026-12-04")))).toBe("2026-12-05")
    // Mauritius day: 21:30 UTC on 27 Nov is 28 Nov in Mauritius = 8 days after the 20th
    expect(reviewDueDate(o({ delivery_method: "Home Delivery", delivery_date: "2026-11-20" }, [{ created_at: "2026-11-27T21:30:00Z" }]))).toBeNull()
    // manual-only orders count from the booked day itself: never late
    expect(reviewDueDate(o({ delivery_method: "Home Delivery", delivery_date: "2026-10-01", dm_delivered: true }))).toBe("2026-10-02")
    expect(isJustDelivered(o({ delivery_method: "Home Delivery", delivery_date: "2026-11-20" }, marked("2026-12-04")), "2026-12-04")).toBe(false)
  })
  it("postage: 5 days after posting", () => {
    const posted25 = [{ created_at: "2026-11-25T06:00:00Z" }]
    expect(reviewDueDate(o({ delivery_method: "Postage" }, posted25))).toBe("2026-11-30")
    expect(reviewDueDate(o({ delivery_method: "Rodrigues Postage" }, posted25))).toBe("2026-11-30")
    expect(reviewDueDate(o({ delivery_method: "Postage", delivery_date: "2026-11-25" }))).toBeNull()
  })
  it("never asked: DailyRelief, unknown way, unreadable dates", () => {
    const delivered25 = [{ created_at: "2026-11-25T06:00:00Z" }]
    expect(reviewDueDate(o({ delivery_method: "Home Delivery", point_of_sale: "DailyRelief" }, delivered25))).toBeNull()
    expect(reviewDueDate(o({ delivery_method: "Courier X" }, delivered25))).toBeNull()
    expect(reviewDueDate(o({ delivery_method: "Home Delivery" }, [{ created_at: "not a date" }]))).toBeNull()
    expect(reviewDueDate(o({ delivery_method: "Home Delivery", dm_delivered: true }, [], "not a date"))).toBeNull()
    expect(isAskable(o({ delivery_method: "Home Delivery", dm_delivered: true }, [], "not a date"), "2026-11-27")).toBe(false)
  })
  it("askable window", () => {
    const due = (day: string, extra: Record<string, unknown> = {}, status = "pending") =>
      ({ status, created_at: "2026-10-01T08:00:00Z", metadata: { delivery_method: "Home Delivery", ...extra }, fulfillments: [{ created_at: `${day}T06:00:00Z` }] })
    expect(isAskable(due("2026-11-26"), "2026-11-27")).toBe(true) // due today
    expect(isAskable(due("2026-11-27"), "2026-11-27")).toBe(false) // due tomorrow
    // Asked already: stays 30 days so the reminder can still show.
    expect(isAskable(due("2026-10-27"), "2026-11-27", { asked: true })).toBe(true) // due 2026-10-28 = 30 days ago
    expect(isAskable(due("2026-10-26"), "2026-11-27", { asked: true })).toBe(false) // 31 days ago
    // Never asked: drops off after 7 days (Rahvi, 4 Dec 2026).
    expect(isAskable(due("2026-11-19"), "2026-11-27")).toBe(true) // due 20 Nov = 7 days ago
    expect(isAskable(due("2026-11-18"), "2026-11-27")).toBe(false) // 8 days ago
    expect(isAskable(due("2026-11-26", {}, "canceled"), "2026-11-27")).toBe(false)
    expect(isAskable(due("2026-11-26", { exchanged_from: "order_x" }), "2026-11-27")).toBe(false)
  })
  it("just delivered: marked delivered (or posted) but not due yet, so staff can ask early", () => {
    const sent = (day: string, extra: Record<string, unknown> = {}, status = "pending") =>
      ({ status, created_at: "2026-10-01T08:00:00Z", metadata: { delivery_method: "Home Delivery", ...extra }, fulfillments: [{ created_at: `${day}T06:00:00Z` }] })
    expect(isJustDelivered(sent("2026-11-27"), "2026-11-27")).toBe(true) // delivered today, due tomorrow
    expect(isJustDelivered(sent("2026-11-26"), "2026-11-27")).toBe(false) // due today: the normal list has it
    expect(isJustDelivered(sent("2026-11-23", { delivery_method: "Postage" }), "2026-11-27")).toBe(true) // posted, due the 28th
    expect(isJustDelivered(sent("2026-11-22", { delivery_method: "Postage" }), "2026-11-27")).toBe(false) // due today
    expect(isJustDelivered(sent("2026-11-27", {}, "canceled"), "2026-11-27")).toBe(false)
    expect(isJustDelivered(sent("2026-11-27", { exchanged_from: "order_x" }), "2026-11-27")).toBe(false)
    expect(isJustDelivered(sent("2026-11-27", { point_of_sale: "DailyRelief" }), "2026-11-27")).toBe(false)
    const notDelivered = { status: "pending", created_at: "2026-11-27T05:00:00Z", metadata: { delivery_method: "Home Delivery", delivery_date: "2026-11-27" }, fulfillments: [] }
    expect(isJustDelivered(notDelivered, "2026-11-27")).toBe(false)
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
