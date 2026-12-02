import { MedusaError } from "@medusajs/framework/utils"

import type { ReviewRequestDTO } from "../../modules/review"
import type { ReviewKind } from "../review-rules"
import {
  buildPublicRequest,
  getPublicRequest,
  parseSubmitBody,
  preparePhotoUpload,
  sendReviewError,
  submitReview,
  type OrderForReview,
  type SubmitDeps,
  type SubmitInput,
} from "../review-submit"

const NOW = new Date("2026-11-29T10:00:00Z")
const DAY = 24 * 60 * 60 * 1000

const cat = (handle: string, parent?: string) => ({
  handle,
  parent_category: parent ? { handle: parent } : null,
})
const DRESS = { categories: [cat("dresses", "clothing")] }
const PJ = { categories: [cat("pajamas", "lingerie")] }
const AD = { categories: [cat("intimates", "women")] }

type Item = OrderForReview["items"][number]
const dressA: Item = { title: "Satin Midi Dress", thumbnail: "https://cdn/a.jpg", product_id: "prod_a", product: DRESS }
const dressB: Item = { title: "Wrap Dress", thumbnail: "https://cdn/b.jpg", product_id: "prod_b", product: DRESS }
const pajamas: Item = { title: "Cotton Pajama Set", thumbnail: "https://cdn/pj.jpg", product_id: "prod_pj", product: PJ }
const teddy: Item = { title: "Silk Teddy", thumbnail: "https://cdn/teddy.jpg", product_id: "prod_ad", product: AD }
const custom: Item = { title: "Hem alteration for Mrs X", thumbnail: null, product_id: null, product: null }

const dresses = (n: number): Item[] =>
  Array.from({ length: n }, (_, i) => ({
    title: `Dress ${i}`,
    thumbnail: null,
    product_id: `prod_${i}`,
    product: DRESS,
  }))

function makeOrder(items: Item[]): OrderForReview {
  return {
    id: "order_1",
    display_id: 1203,
    status: "pending",
    first_name: "Anaïs",
    last_name: "lebon",
    items,
  }
}

function makeRequest(kind: ReviewKind, over: Partial<ReviewRequestDTO> = {}): ReviewRequestDTO {
  return {
    id: "revreq_1",
    order_id: "order_1",
    token: "tok_1",
    kind,
    expires_at: new Date(NOW.getTime() + 10 * DAY),
    asked_at: null,
    asked_via: null,
    reminded_at: null,
    skipped_at: null,
    used_at: null,
    created_at: new Date(NOW.getTime() - 20 * DAY),
    updated_at: new Date(NOW.getTime() - 20 * DAY),
    ...over,
  }
}

function fakeReviews(request: ReviewRequestDTO) {
  const claimed = new Set<string>()
  const reviews = new Map<string, Record<string, unknown>>()
  const photos = new Map<string, Record<string, unknown>>()
  let n = 0
  return {
    reviews,
    photos,
    // A fresh copy each time: two racing submits both see used_at = null.
    getRequestByToken: jest.fn(async (t: string) => (t === request.token ? { ...request } : null)),
    claimRequest: jest.fn(async (id: string) => {
      if (claimed.has(id)) return false
      claimed.add(id)
      return true
    }),
    releaseRequest: jest.fn(async (id: string) => {
      claimed.delete(id)
    }),
    createReviews: jest.fn(async (data: Record<string, unknown>) => {
      const row = { id: `rev_${++n}`, ...data }
      reviews.set(row.id, row)
      return row
    }),
    createReviewPhotos: jest.fn(async (rows: Record<string, unknown>[]) =>
      rows.map((r) => {
        const row = { id: `revph_${++n}`, ...r }
        photos.set(row.id, row)
        return row
      }),
    ),
    deleteReviews: jest.fn(async (ids: string | string[]) => {
      for (const id of [ids].flat()) reviews.delete(id)
    }),
    deleteReviewPhotos: jest.fn(async (ids: string | string[]) => {
      for (const id of [ids].flat()) photos.delete(id)
    }),
  }
}

function fakeLoyalty() {
  return {
    adjustPoints: jest.fn(),
    getAccount: jest.fn(async () => ({ points_balance: 125 })),
    hasWelcomeBonus: jest.fn(async () => true),
    getSettings: jest.fn(async () => ({ welcome_bonus_points: 100 })),
  }
}

function setup(kind: ReviewKind, items: Item[], over: Partial<ReviewRequestDTO> = {}) {
  const request = makeRequest(kind, over)
  const reviews = fakeReviews(request)
  const loyalty = fakeLoyalty()
  const order = makeOrder(items)
  const loadOrder = jest.fn(async () => order)
  // Default: an account created 2 minutes ago (just signed up on the review page).
  const loadCustomerCreatedAt = jest.fn(async (): Promise<Date | null> => new Date(NOW.getTime() - 2 * 60 * 1000))
  const deps = { reviews, loyalty, loadOrder, loadCustomerCreatedAt } as unknown as SubmitDeps
  return { request, reviews, loyalty, order, loadOrder, loadCustomerCreatedAt, deps }
}

const HEX = "0123456789abcdef0123456789abcdef"
const key = (orderId = "order_1", ext = "jpg", hex = HEX) => `reviews/${orderId}/${hex}.${ext}`
const WORDS = "  Love this dress, it fits perfectly!  "

function input(over: Partial<SubmitInput> = {}): SubmitInput {
  return {
    token: "tok_1",
    customerId: "cus_1",
    words: WORDS,
    photos: [],
    consent_website: true,
    consent_stories: false,
    ...over,
  }
}

describe("submitReview", () => {
  it("photo order: words + 2 photos", async () => {
    const s = setup("photo", [dressA, dressB])
    // pre-read 125, re-read after the 25-point credit 150
    s.loyalty.getAccount.mockResolvedValueOnce({ points_balance: 125 }).mockResolvedValue({ points_balance: 150 })
    const result = await submitReview(
      s.deps,
      input({
        photos: [
          { product_id: "prod_a", photo_key: key() },
          { product_id: "prod_b", photo_key: key("order_1", "png", "f".repeat(32)) },
        ],
      }),
      NOW,
    )

    expect(s.loyalty.adjustPoints).toHaveBeenCalledTimes(1)
    expect(s.loyalty.adjustPoints).toHaveBeenCalledWith("cus_1", 25, { reason: "Review #1203 words" })
    const photos = [...s.reviews.photos.values()]
    expect(photos).toHaveLength(2)
    expect(photos.every((p) => p.status === "pending" && p.points === 0)).toBe(true)
    expect(photos.map((p) => p.product_title)).toEqual(["Satin Midi Dress", "Wrap Dress"])
    const [review] = [...s.reviews.reviews.values()]
    expect(review).toMatchObject({
      order_id: "order_1",
      request_id: "revreq_1",
      customer_id: "cus_1",
      words: "Love this dress, it fits perfectly!",
      words_points: 25,
      consent_website: true,
      consent_stories: false,
      display_name: "Anaïs L.",
    })
    expect(photos.every((p) => p.review_id === review.id)).toBe(true)
    expect(result).toMatchObject({
      review_id: review.id,
      points_now: 25,
      points_pending: 50,
      balance: 150,
      welcome_pending: false,
    })
  })

  it("photo order: photos only", async () => {
    const s = setup("photo", [dressA, dressB])
    const result = await submitReview(
      s.deps,
      input({ words: null, photos: [{ product_id: "prod_a", photo_key: key() }] }),
      NOW,
    )
    expect(s.loyalty.adjustPoints).not.toHaveBeenCalled()
    expect(result).toMatchObject({ points_now: 0, points_pending: 25, balance: 125 })
    const [review] = [...s.reviews.reviews.values()]
    expect(review).toMatchObject({ words: null, words_points: 0 })
  })

  it("words order: words", async () => {
    const s = setup("words", [dressA, pajamas])
    const result = await submitReview(s.deps, input(), NOW)
    expect(s.loyalty.adjustPoints).toHaveBeenCalledWith("cus_1", 50, { reason: "Review #1203 words" })
    expect(result).toMatchObject({ points_now: 50, points_pending: 0 })
    expect(s.reviews.createReviewPhotos).not.toHaveBeenCalled()
  })

  it("private order: words, reviewer shown as Verified buyer", async () => {
    const s = setup("private", [dressA, teddy])
    await submitReview(s.deps, input(), NOW)
    expect(s.loyalty.adjustPoints).toHaveBeenCalledWith("cus_1", 50, { reason: "Review #1203 words" })
    const [review] = [...s.reviews.reviews.values()]
    expect(review.display_name).toBe("Verified buyer")
  })

  const p = (product_id: string, photo_key = key()) => ({ product_id, photo_key })
  const rejections: [string, ReviewKind, Item[], Partial<SubmitInput>, string][] = [
    ["photos on a words request", "words", [dressA, pajamas], { photos: [p("prod_a")] }, "Photos can't be added to this order."],
    ["photos on a private request", "private", [dressA, teddy], { photos: [p("prod_a")] }, "Photos can't be added to this order."],
    ["6 photos", "photo", dresses(6), { photos: dresses(6).map((d) => p(d.product_id!)) }, "You can add up to 5 photos."],
    ["2 photos for one product", "photo", [dressA, dressB], { photos: [p("prod_a"), p("prod_a", key("order_1", "png"))] }, "Please add only one photo per item."],
    ["product not in the order", "photo", [dressA], { photos: [p("prod_zz")] }, "That item isn't in this order."],
    ["photo of an item that can't have one", "photo", [dressA, teddy], { photos: [p("prod_ad")] }, "This item can't have a photo."],
    ["a lingerie photo on a mixed photo link", "photo", [dressA, pajamas], { photos: [p("prod_pj")] }, "This item can't have a photo."],
    ["photo_key outside the order prefix", "photo", [dressA], { photos: [p("prod_a", key("order_2"))] }, "A photo didn't upload properly. Please add it again."],
    ["photo_key with a path trick", "photo", [dressA], { photos: [p("prod_a", "reviews/order_1/../../newsletter/x.jpg")] }, "A photo didn't upload properly. Please add it again."],
    ["words of 14 characters after trimming", "photo", [dressA], { words: `   ${"a".repeat(14)}   ` }, "Please write at least 15 characters."],
    ["a photo order with no words and no photos", "photo", [dressA], { words: null, photos: [] }, "Please add a photo or write a few words."],
    ["a words order with blank words", "words", [pajamas], { words: "    " }, "Please write at least 15 characters."],
  ]

  it.each(rejections)("rejects %s (INVALID_DATA, nothing created)", async (_name, kind, items, over, message) => {
    const s = setup(kind, items)
    const err = await submitReview(s.deps, input(over), NOW).catch((e) => e)
    expect(err).toBeInstanceOf(MedusaError)
    expect(err.type).toBe(MedusaError.Types.INVALID_DATA)
    expect(err.message).toBe(message)
    expect(s.reviews.claimRequest).not.toHaveBeenCalled()
    expect(s.reviews.createReviews).not.toHaveBeenCalled()
    expect(s.reviews.createReviewPhotos).not.toHaveBeenCalled()
    expect(s.loyalty.adjustPoints).not.toHaveBeenCalled()
  })

  it("words over 2000 characters after trimming are refused; 2000 is fine", async () => {
    const long = setup("words", [pajamas])
    const err = await submitReview(long.deps, input({ words: `  ${"a".repeat(2001)}  ` }), NOW).catch((e) => e)
    expect(err.type).toBe(MedusaError.Types.INVALID_DATA)
    expect(err.message).toBe("Please keep your review under 2000 characters.")
    expect(long.reviews.claimRequest).not.toHaveBeenCalled()
    expect(long.reviews.createReviews).not.toHaveBeenCalled()

    const max = setup("words", [pajamas])
    await expect(submitReview(max.deps, input({ words: `  ${"a".repeat(2000)}  ` }), NOW)).resolves.toMatchObject({
      points_now: 50,
    })
  })

  it("names the minimum in the words message", async () => {
    const s = setup("photo", [dressA])
    await expect(submitReview(s.deps, input({ words: "a".repeat(14) }), NOW)).rejects.toThrow(
      "Please write at least 15 characters.",
    )
  })

  it("never echoes a private title in an error", async () => {
    const s = setup("photo", [dressA, teddy])
    const err = await submitReview(s.deps, input({ photos: [p("prod_ad")] }), NOW).catch((e) => e)
    expect(String(err.message)).not.toContain("Silk Teddy")
    expect(String(err.message)).not.toContain("prod_ad")
  })

  it("expired link", async () => {
    const s = setup("photo", [dressA], { expires_at: new Date(NOW.getTime() - 1000) })
    const err = await submitReview(s.deps, input(), NOW).catch((e) => e)
    expect(err.type).toBe(MedusaError.Types.NOT_ALLOWED)
    expect(err.message).toBe("This link has expired")
    expect(s.reviews.claimRequest).not.toHaveBeenCalled()
  })

  it("used link", async () => {
    const s = setup("photo", [dressA], { used_at: new Date(NOW.getTime() - DAY) })
    const err = await submitReview(s.deps, input(), NOW).catch((e) => e)
    expect(err.type).toBe(MedusaError.Types.NOT_ALLOWED)
    expect(err.message).toBe("This review is already in")
    expect(s.reviews.claimRequest).not.toHaveBeenCalled()
  })

  it("unknown token", async () => {
    const s = setup("photo", [dressA])
    const err = await submitReview(s.deps, input({ token: "nope" }), NOW).catch((e) => e)
    expect(err.type).toBe(MedusaError.Types.NOT_FOUND)
  })

  it("two submits at once: one review, one credit", async () => {
    const s = setup("photo", [dressA, dressB])
    const body = input({ photos: [p("prod_a")] })
    const results = await Promise.allSettled([
      submitReview(s.deps, body, NOW),
      submitReview(s.deps, body, NOW),
    ])
    const fulfilled = results.filter((r) => r.status === "fulfilled")
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected")
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect(rejected[0].reason.message).toBe("This review is already in")
    expect(s.loyalty.adjustPoints).toHaveBeenCalledTimes(1)
    expect(s.reviews.reviews.size).toBe(1)
    expect(s.reviews.photos.size).toBe(1)
  })

  it("credit fails: nothing kept", async () => {
    const s = setup("photo", [dressA, dressB])
    s.loyalty.adjustPoints.mockRejectedValue(new Error("db down"))
    await expect(
      submitReview(s.deps, input({ photos: [p("prod_a"), p("prod_b", key("order_1", "png"))] }), NOW),
    ).rejects.toThrow("db down")
    expect(s.reviews.reviews.size).toBe(0)
    expect(s.reviews.photos.size).toBe(0)
    expect(s.reviews.deleteReviews).toHaveBeenCalled()
    expect(s.reviews.deleteReviewPhotos).toHaveBeenCalled()
    expect(s.reviews.releaseRequest).toHaveBeenCalledWith("revreq_1")
  })

  it("photo rows fail: review deleted and claim released", async () => {
    const s = setup("photo", [dressA])
    s.reviews.createReviewPhotos.mockRejectedValue(new Error("unique violation"))
    await expect(submitReview(s.deps, input({ photos: [p("prod_a")] }), NOW)).rejects.toThrow(
      "unique violation",
    )
    expect(s.reviews.reviews.size).toBe(0)
    expect(s.reviews.releaseRequest).toHaveBeenCalledWith("revreq_1")
    expect(s.loyalty.adjustPoints).not.toHaveBeenCalled()
  })

  it("a failing clean-up step doesn't skip the others or hide the error", async () => {
    const s = setup("photo", [dressA])
    s.loyalty.adjustPoints.mockRejectedValue(new Error("db down"))
    s.reviews.deleteReviewPhotos.mockRejectedValue(new Error("delete failed"))
    await expect(submitReview(s.deps, input({ photos: [p("prod_a")] }), NOW)).rejects.toThrow("db down")
    expect(s.reviews.deleteReviews).toHaveBeenCalled()
    expect(s.reviews.releaseRequest).toHaveBeenCalledWith("revreq_1")
  })

  it("skipped link is closed: This link has expired, nothing created", async () => {
    const s = setup("photo", [dressA], { skipped_at: new Date(NOW.getTime() - DAY) })
    const err = await submitReview(s.deps, input(), NOW).catch((e) => e)
    expect(err.type).toBe(MedusaError.Types.NOT_ALLOWED)
    expect(err.message).toBe("This link has expired")
    expect(s.reviews.claimRequest).not.toHaveBeenCalled()
    expect(s.reviews.createReviews).not.toHaveBeenCalled()
    expect(s.loyalty.adjustPoints).not.toHaveBeenCalled()
  })

  it("a cancelled order's link is closed: This link has expired, nothing created", async () => {
    const s = setup("photo", [dressA])
    s.order.status = "canceled"
    const err = await submitReview(s.deps, input(), NOW).catch((e) => e)
    expect(err.type).toBe(MedusaError.Types.NOT_ALLOWED)
    expect(err.message).toBe("This link has expired")
    expect(s.reviews.claimRequest).not.toHaveBeenCalled()
    expect(s.loyalty.adjustPoints).not.toHaveBeenCalled()
  })

  it("welcome lands mid-submit: not pending, balance read after the credit", async () => {
    const s = setup("photo", [dressA])
    s.loyalty.adjustPoints.mockResolvedValue({ points_balance: 25 })
    // before the claim: no welcome yet; after the credit: it has landed (+100)
    s.loyalty.hasWelcomeBonus.mockResolvedValue(true)
    s.loyalty.getAccount.mockResolvedValueOnce({ points_balance: 0 }).mockResolvedValue({ points_balance: 125 })
    const result = await submitReview(s.deps, input(), NOW)
    expect(result.welcome_pending).toBe(false)
    expect(result.balance).toBe(125)
  })

  it("the re-read after the credit failing never breaks a paid submit", async () => {
    const s = setup("photo", [dressA])
    s.loyalty.adjustPoints.mockResolvedValue({ points_balance: 25 })
    s.loyalty.hasWelcomeBonus.mockRejectedValue(new Error("db blip"))
    const result = await submitReview(s.deps, input(), NOW)
    expect(result).toMatchObject({ welcome_pending: false, balance: 25 })
  })

  it("a failing undo is logged with the ids", async () => {
    const s = setup("photo", [dressA])
    const logger = { error: jest.fn() }
    ;(s.deps as any).logger = logger
    s.loyalty.adjustPoints.mockRejectedValue(new Error("db down"))
    s.reviews.deleteReviews.mockRejectedValue(new Error("delete failed"))
    await expect(submitReview(s.deps, input(), NOW)).rejects.toThrow("db down")
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("review rev_1 not deleted"))
  })

  it("an older account with no welcome row: welcome not pending", async () => {
    const s = setup("photo", [dressA])
    s.loyalty.hasWelcomeBonus.mockResolvedValue(false)
    s.loadCustomerCreatedAt.mockResolvedValue(new Date(NOW.getTime() - 11 * 60 * 1000))
    const result = await submitReview(s.deps, input(), NOW)
    expect(result).toMatchObject({ welcome_pending: false, welcome_bonus: 100 })
  })

  it("no customer record found: welcome not pending", async () => {
    const s = setup("photo", [dressA])
    s.loyalty.hasWelcomeBonus.mockResolvedValue(false)
    s.loadCustomerCreatedAt.mockResolvedValue(null)
    const result = await submitReview(s.deps, input(), NOW)
    expect(result.welcome_pending).toBe(false)
  })

  it("a new account that already has its welcome row: not pending", async () => {
    const s = setup("photo", [dressA])
    const result = await submitReview(s.deps, input(), NOW)
    expect(s.loadCustomerCreatedAt).toHaveBeenCalledWith("cus_1")
    expect(result.welcome_pending).toBe(false)
  })

  it("welcome pending is reported", async () => {
    const s = setup("photo", [dressA])
    s.loyalty.hasWelcomeBonus.mockResolvedValue(false)
    const result = await submitReview(s.deps, input(), NOW)
    expect(result).toMatchObject({ welcome_pending: true, welcome_bonus: 100 })
  })
})

describe("buildPublicRequest", () => {
  it("dress + After Dark + custom line: private, nothing private in the JSON", () => {
    const order = makeOrder([dressA, teddy, custom])
    const result = buildPublicRequest(order, makeRequest("private"), NOW)
    expect(result).toEqual({
      first_name: "Anaïs",
      last_name: "lebon",
      display_id: 1203,
      kind: "private",
      status: "open",
      items: [
        {
          type: "product",
          title: "Satin Midi Dress",
          thumbnail: "https://cdn/a.jpg",
          product_id: "prod_a",
          photo_allowed: false,
        },
        { type: "discreet" },
        { type: "other" },
      ],
    })
    const json = JSON.stringify(result)
    expect(json).not.toContain("Silk Teddy")
    expect(json).not.toContain("teddy.jpg")
    expect(json).not.toContain("prod_ad")
    expect(json).not.toContain("Hem alteration")
  })

  it("dress + pajamas: words kind, no photo slot on either", () => {
    const result = buildPublicRequest(makeOrder([dressA, pajamas]), makeRequest("words"), NOW)
    expect(result.kind).toBe("words")
    const products = result.items.filter((i) => i.type === "product")
    expect(products).toHaveLength(2)
    expect(products.every((i) => i.type === "product" && i.photo_allowed === false)).toBe(true)
  })

  it("photo order: only photo products get a slot", () => {
    const result = buildPublicRequest(makeOrder([dressA, pajamas]), makeRequest("photo"), NOW)
    expect(result.items).toEqual([
      expect.objectContaining({ product_id: "prod_a", photo_allowed: true }),
      expect.objectContaining({ product_id: "prod_pj", photo_allowed: false }),
    ])
  })

  it("two lines of one product show once", () => {
    const sizeM = { ...dressA, title: "Satin Midi Dress (M)" }
    const result = buildPublicRequest(makeOrder([dressA, sizeM, teddy, teddy]), makeRequest("private"), NOW)
    expect(result.items).toHaveLength(2)
  })

  it("dollup-admin auto lines (Discount, Adjustment, Delivery) never show, not even as Other item", () => {
    const auto = (title: string): Item => ({ title, thumbnail: null, product_id: null, product: null })
    const result = buildPublicRequest(
      makeOrder([dressA, auto("Discount"), auto("Adjustment"), auto("Delivery — Home Delivery")]),
      makeRequest("photo"),
      NOW,
    )
    expect(result.items).toEqual([
      {
        type: "product",
        title: "Satin Midi Dress",
        thumbnail: "https://cdn/a.jpg",
        product_id: "prod_a",
        photo_allowed: true,
      },
    ])
  })

  it("a product that no longer exists shows as Other item", () => {
    const gone: Item = { title: "Silk Teddy", thumbnail: "https://cdn/teddy.jpg", product_id: "prod_gone", product: null }
    const result = buildPublicRequest(makeOrder([gone]), makeRequest("words"), NOW)
    expect(result.items).toEqual([{ type: "other" }])
  })

  it("a skipped link reads as expired, with no items", () => {
    const result = buildPublicRequest(
      makeOrder([dressA]),
      makeRequest("photo", { skipped_at: new Date(NOW.getTime() - DAY) }),
      NOW,
    )
    expect(result).toMatchObject({ status: "expired", items: [] })
    // a used link that staff later skipped still reads as used (thank-you page)
    const usedThenSkipped = buildPublicRequest(
      makeOrder([dressA]),
      makeRequest("photo", { used_at: NOW, skipped_at: NOW }),
      NOW,
    )
    expect(usedThenSkipped.status).toBe("used")
  })

  it("a cancelled order reads as expired, with no items (a used one stays used)", () => {
    const order = { ...makeOrder([dressA]), status: "canceled" }
    expect(buildPublicRequest(order, makeRequest("photo"), NOW)).toMatchObject({ status: "expired", items: [] })
    expect(buildPublicRequest(order, makeRequest("photo", { used_at: NOW }), NOW).status).toBe("used")
  })

  it("used and expired links carry no items", () => {
    const used = buildPublicRequest(makeOrder([dressA]), makeRequest("photo", { used_at: NOW }), NOW)
    expect(used).toMatchObject({ status: "used", items: [] })
    const expired = buildPublicRequest(
      makeOrder([dressA]),
      makeRequest("photo", { expires_at: new Date(NOW.getTime() - 1) }),
      NOW,
    )
    expect(expired).toMatchObject({ status: "expired", items: [] })
  })
})

describe("getPublicRequest", () => {
  it("unknown token is NOT_FOUND", async () => {
    const s = setup("photo", [dressA])
    const err = await getPublicRequest(s.deps, "nope", NOW).catch((e) => e)
    expect(err.type).toBe(MedusaError.Types.NOT_FOUND)
    expect(s.loadOrder).not.toHaveBeenCalled()
  })

  it("loads the order of the request", async () => {
    const s = setup("photo", [dressA])
    const result = await getPublicRequest(s.deps, "tok_1", NOW)
    expect(s.loadOrder).toHaveBeenCalledWith("order_1")
    expect(result.status).toBe("open")
  })
})

describe("preparePhotoUpload", () => {
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)])
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(100, 2)])
  const body = (over: Record<string, unknown> = {}) => ({
    token: "tok_1",
    product_id: "prod_a",
    content_type: "image/jpeg",
    base64: JPEG.toString("base64"),
    ...over,
  })

  it("returns a sha key under the order prefix", async () => {
    const s = setup("photo", [dressA, dressB])
    const out = await preparePhotoUpload(s.deps, body(), NOW)
    expect(out.key).toMatch(/^reviews\/order_1\/[0-9a-f]{32}\.jpg$/)
    expect(out.contentType).toBe("image/jpeg")
    // pending photos may be deleted on reject: never edge-cached
    expect(out.cacheControl).toBe("no-store")
    expect(out.body.equals(JPEG)).toBe(true)
    const png = await preparePhotoUpload(
      s.deps,
      body({ product_id: "prod_b", content_type: "image/png", base64: PNG.toString("base64") }),
      NOW,
    )
    expect(png.key).toMatch(/^reviews\/order_1\/[0-9a-f]{32}\.png$/)
  })

  it("the key it returns passes submit's key check", async () => {
    const s = setup("photo", [dressA])
    const out = await preparePhotoUpload(s.deps, body(), NOW)
    await expect(
      submitReview(s.deps, input({ words: null, photos: [{ product_id: "prod_a", photo_key: out.key }] }), NOW),
    ).resolves.toMatchObject({ points_pending: 25 })
  })

  const bad: [string, ReviewKind, Item[], Record<string, unknown>, string][] = [
    ["a words request", "words", [dressA, pajamas], {}, MedusaError.Types.INVALID_DATA],
    ["a private request", "private", [dressA, teddy], {}, MedusaError.Types.INVALID_DATA],
    ["a product not in the order", "photo", [dressA], { product_id: "prod_zz" }, MedusaError.Types.INVALID_DATA],
    ["a private product", "photo", [dressA, teddy], { product_id: "prod_ad" }, MedusaError.Types.INVALID_DATA],
    ["a words product", "photo", [dressA, pajamas], { product_id: "prod_pj" }, MedusaError.Types.INVALID_DATA],
    ["a gif", "photo", [dressA], { content_type: "image/gif" }, MedusaError.Types.INVALID_DATA],
    ["an empty file", "photo", [dressA], { base64: "" }, MedusaError.Types.INVALID_DATA],
    ["a file that isn't a JPEG", "photo", [dressA], { base64: Buffer.from("hello world").toString("base64") }, MedusaError.Types.INVALID_DATA],
    ["a PNG labelled JPEG", "photo", [dressA], { base64: PNG.toString("base64") }, MedusaError.Types.INVALID_DATA],
    ["a file over 2 MB", "photo", [dressA], { base64: Buffer.concat([JPEG, Buffer.alloc(2 * 1024 * 1024)]).toString("base64") }, MedusaError.Types.INVALID_DATA],
    ["an unknown token", "photo", [dressA], { token: "nope" }, MedusaError.Types.NOT_FOUND],
  ]

  it.each(bad)("rejects %s", async (_name, kind, items, over, type) => {
    const s = setup(kind, items)
    const err = await preparePhotoUpload(s.deps, body(over), NOW).catch((e) => e)
    expect(err).toBeInstanceOf(MedusaError)
    expect(err.type).toBe(type)
    expect(String(err.message)).not.toContain("Silk Teddy")
  })

  it("rejects a skipped link as expired", async () => {
    const s = setup("photo", [dressA], { skipped_at: NOW })
    await expect(preparePhotoUpload(s.deps, body(), NOW)).rejects.toThrow("This link has expired")
  })

  it("rejects a cancelled order's link as expired", async () => {
    const s = setup("photo", [dressA])
    s.order.status = "canceled"
    await expect(preparePhotoUpload(s.deps, body(), NOW)).rejects.toThrow("This link has expired")
  })

  it("rejects a used or expired link", async () => {
    const used = setup("photo", [dressA], { used_at: NOW })
    await expect(preparePhotoUpload(used.deps, body(), NOW)).rejects.toThrow("This review is already in")
    const expired = setup("photo", [dressA], { expires_at: new Date(NOW.getTime() - 1) })
    await expect(preparePhotoUpload(expired.deps, body(), NOW)).rejects.toThrow("This link has expired")
  })
})

describe("parseSubmitBody", () => {
  it("normalises a good body", () => {
    expect(
      parseSubmitBody({
        words: "Lovely dress, thank you!",
        photos: [{ product_id: "prod_a", photo_key: key() }],
        consent_website: true,
      }),
    ).toEqual({
      words: "Lovely dress, thank you!",
      photos: [{ product_id: "prod_a", photo_key: key() }],
      consent_website: true,
      consent_stories: false,
    })
    expect(parseSubmitBody({})).toEqual({
      words: null,
      photos: [],
      consent_website: false,
      consent_stories: false,
    })
  })

  it.each([
    ["words not a string", { words: 42 }],
    ["photos not an array", { photos: "x" }],
    ["a photo without a key", { photos: [{ product_id: "prod_a" }] }],
    ["no body", null],
  ])("rejects %s", (_name, raw) => {
    expect(() => parseSubmitBody(raw)).toThrow(MedusaError)
  })
})

describe("sendReviewError", () => {
  const res = () => {
    const r: any = {}
    r.status = jest.fn(() => r)
    r.json = jest.fn(() => r)
    return r
  }

  it.each([
    [MedusaError.Types.INVALID_DATA, 400],
    [MedusaError.Types.UNAUTHORIZED, 401],
    [MedusaError.Types.NOT_FOUND, 404],
    [MedusaError.Types.NOT_ALLOWED, 409],
  ])("maps %s to %i with its message", (type, code) => {
    const r = res()
    sendReviewError(r, new MedusaError(type, "This link has expired"))
    expect(r.status).toHaveBeenCalledWith(code)
    expect(r.json).toHaveBeenCalledWith({ message: "This link has expired" })
  })

  it("hides internal errors and logs them", () => {
    const r = res()
    const logger = { error: jest.fn() }
    sendReviewError(r, new Error("R2 not configured: set R2_BUCKET"), logger)
    expect(r.status).toHaveBeenCalledWith(500)
    expect(r.json).toHaveBeenCalledWith({ message: "Something went wrong. Please try again." })
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("R2 not configured"))
  })
})

describe("ReviewModuleService runtime method names", () => {
  it("has the photo CRUD names reviewPhotoCrud exposes (not the typed 'Photoes')", () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Service = require("../../modules/review/service").default
    const proto = Service.prototype
    for (const name of [
      "createReviews",
      "deleteReviews",
      "createReviewPhotos",
      "listReviewPhotos",
      "updateReviewPhotos",
      "deleteReviewPhotos",
    ]) {
      expect(typeof proto[name]).toBe("function")
    }
    expect(proto.createReviewPhotoes).toBeUndefined()
  })
})
