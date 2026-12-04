import { MedusaError } from "@medusajs/framework/utils"

import type { ReviewDTO, ReviewPhotoDTO, ReviewRequestDTO } from "../../modules/review"
import { loadQueueRows, loadStaffReviews } from "../review-load"
import { reviewLink, type ReviewKind } from "../review-rules"
import {
  buildQueue,
  decidePhotos,
  manualDisplayIds,
  takeBackReviewPoints,
  type DecideDeps,
  type QueueOrder,
  type TakeBackDeps,
} from "../review-staff"

const TODAY = "2026-11-27"
const NOW = new Date("2026-11-27T06:00:00Z") // 10:00 in Mauritius
const DAY = 24 * 60 * 60 * 1000

/** Lets concurrent calls interleave at every fake await, like real DB round trips. */
const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

const cat = (handle: string, parent?: string) => ({
  handle,
  parent_category: parent ? { handle: parent } : null,
})
const DRESS = { categories: [cat("dresses", "clothing")] }
const PJ = { categories: [cat("pajamas", "lingerie")] }
const AD = { categories: [cat("teddies", "intimates")] }

type Item = QueueOrder["items"][number]
const dress: Item = { title: "Satin Midi Dress", thumbnail: "https://cdn/a.jpg", product_id: "prod_a", product: DRESS }
const pajamas: Item = { title: "Cotton Pajama Set", thumbnail: null, product_id: "prod_pj", product: PJ }
const teddy: Item = { title: "Silk Teddy", thumbnail: "https://cdn/t.jpg", product_id: "prod_ad", product: AD }
const custom: Item = { title: "Hem alteration for Mrs X", thumbnail: null, product_id: null, product: null }

function order(over: Partial<QueueOrder> = {}): QueueOrder {
  return {
    id: "order_1",
    display_id: 1203,
    status: "pending",
    first_name: "Anaïs",
    last_name: "Lebon",
    email: "dm-23057000000@dollupboutique.local",
    phone: "+230 5700 0000",
    created_at: "2026-11-20T08:00:00.000Z",
    // Booked the 24th, marked delivered the 25th: due on the 26th.
    metadata: { source: "dm_admin", delivery_method: "Home Delivery", delivery_date: "2026-11-24" },
    fulfillments: [{ created_at: "2026-11-25T06:00:00.000Z" }],
    items: [dress],
    ...over,
  }
}

function request(over: Partial<ReviewRequestDTO> = {}): ReviewRequestDTO {
  return {
    id: "revreq_1",
    order_id: "order_1",
    token: "tok_1",
    kind: "photo",
    expires_at: new Date(NOW.getTime() + 20 * DAY),
    asked_at: null,
    asked_via: null,
    reminded_at: null,
    skipped_at: null,
    used_at: null,
    created_at: new Date(NOW.getTime() - 5 * DAY),
    updated_at: new Date(NOW.getTime() - 5 * DAY),
    ...over,
  }
}

const noCtx = () => ({
  requests: [] as ReviewRequestDTO[],
  reviewedOrderIds: new Set<string>(),
  manualDisplayIds: new Set<number>(),
})

describe("buildQueue", () => {
  it("a due DM order with no request is a row with request: null", () => {
    expect(buildQueue([order()], noCtx(), TODAY)).toEqual([
      {
        order_id: "order_1",
        display_id: 1203,
        name: "Anaïs Lebon",
        phone: "+230 5700 0000",
        email: "dm-23057000000@dollupboutique.local",
        website: false,
        kind: "photo",
        items: ["Satin Midi Dress"],
        due_date: "2026-11-26",
        request: null,
        can_remind: false,
        just_delivered: false,
        delivered_on: "2026-11-25",
        by_post: false,
      },
    ])
  })

  const excluded: [string, QueueOrder, Partial<ReturnType<typeof noCtx>>][] = [
    ["an order with a review", order(), { reviewedOrderIds: new Set(["order_1"]) }],
    ["an order settled by hand (As worn by you #1203)", order(), { manualDisplayIds: new Set([1203]) }],
    ["a skipped request", order(), { requests: [request({ skipped_at: new Date("2026-11-26T08:00:00Z") })] }],
    [
      "a reminded request",
      order(),
      {
        requests: [
          request({
            asked_at: new Date("2026-11-20T08:00:00Z"),
            asked_via: "whatsapp",
            reminded_at: new Date("2026-11-25T08:00:00Z"),
          }),
        ],
      },
    ],
    ["a used request", order(), { requests: [request({ used_at: new Date("2026-11-26T08:00:00Z") })] }],
    [
      "a DailyRelief order",
      order({ metadata: { point_of_sale: "DailyRelief", delivery_method: "Home Delivery", delivery_date: "2026-11-24" } }),
      {},
    ],
    ["a cancelled order", order({ status: "canceled" }), {}],
    ["an unconverted draft order", order({ status: "draft" }), {}],
    [
      "an order not due yet (marked delivered the 27th, due the 28th)",
      order({ fulfillments: [{ created_at: "2026-11-27T06:00:00.000Z" }] }),
      {},
    ],
    ["an order never marked delivered (booked the 24th)", order({ fulfillments: [] }), {}],
  ]

  it.each(excluded)("excludes %s", (_name, o, ctx) => {
    expect(buildQueue([o], { ...noCtx(), ...ctx }, TODAY)).toEqual([])
  })

  it("asked 4 days ago (Mauritius dates) can be reminded; 3 days ago can't", () => {
    // 2026-11-23 21:00 UTC is already the 24th in Mauritius.
    const cases: [Date, boolean][] = [
      [new Date("2026-11-23T08:00:00Z"), true],
      [new Date("2026-11-24T08:00:00Z"), false],
      [new Date("2026-11-23T21:00:00Z"), false],
    ]
    for (const [asked_at, can] of cases) {
      const [row] = buildQueue([order()], { ...noCtx(), requests: [request({ asked_at, asked_via: "whatsapp" })] }, TODAY)
      expect(row.can_remind).toBe(can)
      expect(row.request).toEqual({
        id: "revreq_1",
        link: reviewLink("tok_1"),
        asked_at: asked_at.toISOString(),
        asked_via: "whatsapp",
      })
    }
  })

  // Rahvi, 4 Dec 2026: a never-asked order drops off 7 days after its due day;
  // an asked one stays so its reminder still shows.
  it("never asked and due 8 days ago: gone; asked: still listed for its reminder", () => {
    const old = order({
      metadata: { source: "dm_admin", delivery_method: "Home Delivery", delivery_date: "2026-11-18" },
      fulfillments: [{ created_at: "2026-11-18T06:00:00.000Z" }], // due the 19th = 8 days before TODAY
    })
    expect(buildQueue([old], noCtx(), TODAY)).toEqual([])
    const asked = request({ asked_at: new Date("2026-11-22T08:00:00Z"), asked_via: "whatsapp" })
    const rows = buildQueue([old], { ...noCtx(), requests: [asked] }, TODAY)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ order_id: "order_1", due_date: "2026-11-19", can_remind: true })
  })

  it("a request created but never sent shows its link and can't be reminded", () => {
    const [row] = buildQueue([order()], { ...noCtx(), requests: [request()] }, TODAY)
    expect(row.request).toMatchObject({ id: "revreq_1", asked_at: null, asked_via: null })
    expect(row.can_remind).toBe(false)
  })

  it("items: After Dark shows as Discreet item, a custom line shows its own title, auto lines are hidden", () => {
    const items: Item[] = [
      dress,
      { ...dress, title: "Satin Midi Dress (L)" }, // second size of the same product: one item
      teddy,
      custom,
      { title: "Discount", thumbnail: null, product_id: null, product: null },
      { title: "Adjustment", thumbnail: null, product_id: null, product: null },
      { title: "Delivery — Home Delivery", thumbnail: null, product_id: null, product: null },
      // A product that no longer exists can't be classified: never named.
      { title: "Lace Body (deleted)", thumbnail: null, product_id: "prod_gone", product: null },
    ]
    const [row] = buildQueue([order({ items })], noCtx(), TODAY)
    expect(row.items).toEqual(["Satin Midi Dress", "Discreet item", "Hem alteration for Mrs X", "Discreet item"])
    expect(row.items.join(" ")).not.toContain("Teddy")
    expect(row.kind).toBe("private")
  })

  it("kind: the request's kind wins once it exists (it is what the link does)", () => {
    // Rahvi, 2 Dec 2026: dress + lingerie is a photo order now...
    const [fresh] = buildQueue([order({ items: [dress, pajamas] })], noCtx(), TODAY)
    expect(fresh.kind).toBe("photo")
    // ...but a link already sent as words stays words until it is switched.
    const [asked] = buildQueue(
      [order({ items: [dress, pajamas] })],
      { ...noCtx(), requests: [request({ kind: "words" })] },
      TODAY,
    )
    expect(asked.kind).toBe("words")
  })

  it("website is true when metadata.cart_type is set", () => {
    const [web] = buildQueue(
      [order({ metadata: { cart_type: "default", delivery_method: "Home Delivery", delivery_date: "2026-11-24" } })],
      noCtx(),
      TODAY,
    )
    expect(web.website).toBe(true)
    const [dm] = buildQueue([order()], noCtx(), TODAY)
    expect(dm.website).toBe(false)
  })

  it("sorts oldest due first", () => {
    const rows = buildQueue(
      [
        order({ id: "o_new", display_id: 3, metadata: { delivery_method: "Home Delivery" }, fulfillments: [{ created_at: "2026-11-26T06:00:00.000Z" }] }),
        order({ id: "o_old", display_id: 1, metadata: { delivery_method: "Postage" }, fulfillments: [{ created_at: "2026-11-16T06:00:00.000Z" }] }),
        order({ id: "o_mid", display_id: 2, metadata: { delivery_method: "Pick Up" }, fulfillments: [{ created_at: "2026-11-21T06:00:00.000Z" }] }),
      ],
      noCtx(),
      TODAY,
    )
    expect(rows.map((r) => [r.order_id, r.due_date])).toEqual([
      ["o_old", "2026-11-21"], // posted the 16th, due 6 days ago: inside the 7-day window
      ["o_mid", "2026-11-22"],
      ["o_new", "2026-11-27"],
    ])
  })
})

describe("buildQueue with justDelivered (the staff list)", () => {
  const today = order({ id: "o_today", display_id: 1300, fulfillments: [{ created_at: "2026-11-27T06:00:00.000Z" }] })
  const posted = order({
    id: "o_post",
    display_id: 1301,
    metadata: { delivery_method: "Postage" },
    fulfillments: [{ created_at: "2026-11-24T06:00:00.000Z" }],
  })

  it("off by default (the email job): orders not due yet stay out", () => {
    expect(buildQueue([today, posted], noCtx(), TODAY)).toEqual([])
  })

  it("adds orders delivered today and posted parcels not due yet, flagged just_delivered", () => {
    const rows = buildQueue([order(), today, posted], noCtx(), TODAY, { justDelivered: true })
    expect(rows.map((r) => [r.order_id, r.just_delivered, r.delivered_on, r.by_post, r.due_date])).toEqual([
      ["order_1", false, "2026-11-25", false, "2026-11-26"],
      ["o_today", true, "2026-11-27", false, "2026-11-28"],
      ["o_post", true, "2026-11-24", true, "2026-11-29"],
    ])
  })

  it("a just-delivered order asked today keeps its request and can't be reminded yet", () => {
    const asked = request({ order_id: "o_today", asked_at: new Date("2026-11-27T05:00:00Z"), asked_via: "copy" })
    const [row] = buildQueue([today], { ...noCtx(), requests: [asked] }, TODAY, { justDelivered: true })
    expect(row).toMatchObject({ just_delivered: true, can_remind: false, request: { asked_via: "copy" } })
  })

  const dropped: [string, QueueOrder, Partial<ReturnType<typeof noCtx>>][] = [
    ["already reviewed", today, { reviewedOrderIds: new Set(["o_today"]) }],
    ["skipped", today, { requests: [request({ order_id: "o_today", skipped_at: new Date("2026-11-27T05:00:00Z") })] }],
    ["cancelled", order({ ...today, status: "canceled" }), {}],
    ["never marked delivered", order({ ...today, fulfillments: [] }), {}],
  ]
  it.each(dropped)("still drops an order %s", (_name, o, ctx) => {
    expect(buildQueue([o], { ...noCtx(), ...ctx }, TODAY, { justDelivered: true })).toEqual([])
  })
})

describe("manualDisplayIds", () => {
  it("reads the order number from 'As worn by you #<n>' reasons, admin prefix or not", () => {
    const ids = manualDisplayIds([
      "As worn by you #1203",
      "[admin:user_01] As worn by you #988 photo + words",
      "as worn by you #77",
      "AS WORN BY YOU # 12",
      "As worn by you #x",
      "Review #1300 words",
      null,
    ])
    expect([...ids].sort((a, b) => a - b)).toEqual([12, 77, 988, 1203])
  })
})

// ---------------------------------------------------------------------------
// decidePhotos / takeBackReviewPoints fakes
// ---------------------------------------------------------------------------

function makeReview(over: Partial<ReviewDTO> = {}): ReviewDTO {
  return {
    id: "rev_1",
    order_id: "order_1",
    request_id: "revreq_1",
    customer_id: "cus_1",
    words: "Love this dress, it fits perfectly!",
    words_points: 25,
    consent_website: true,
    consent_stories: true,
    display_name: "Anaïs L.",
    points_taken_back: 0,
    created_at: new Date("2026-11-26T08:00:00Z"),
    updated_at: new Date("2026-11-26T08:00:00Z"),
    ...over,
  }
}

function makePhoto(over: Partial<ReviewPhotoDTO> & { id: string }): ReviewPhotoDTO {
  return {
    review_id: "rev_1",
    product_id: `prod_${over.id}`,
    product_title: "Satin Midi Dress",
    photo_key: `reviews/order_1/${over.id.padEnd(32, "0")}.jpg`,
    status: "pending",
    points: 0,
    decided_at: null,
    created_at: new Date("2026-11-26T08:00:00Z"),
    updated_at: new Date("2026-11-26T08:00:00Z"),
    ...over,
  }
}

function matches(row: Record<string, unknown>, filters: Record<string, unknown> = {}): boolean {
  return Object.entries(filters).every(([k, v]) => (Array.isArray(v) ? v.includes(row[k]) : row[k] === v))
}

/** In-memory review module: reads return copies; decidePhoto/claimTakeBack are once-only like the SQL. */
function fakeReviews(review: ReviewDTO, photoList: ReviewPhotoDTO[]) {
  const photos = new Map(photoList.map((p) => [p.id, { ...p }]))
  const state = { review: { ...review } }
  return {
    state,
    photos,
    listReviews: jest.fn(async (filters: Record<string, unknown> = {}) => {
      await tick()
      return matches(state.review as any, filters) ? [{ ...state.review }] : []
    }),
    listReviewPhotos: jest.fn(async (filters: Record<string, unknown> = {}) => {
      await tick()
      return [...photos.values()].filter((p) => matches(p as any, filters)).map((p) => ({ ...p }))
    }),
    decidePhoto: jest.fn(async (id: string, status: "approved" | "rejected", now: Date = new Date()) => {
      await tick()
      const p = photos.get(id)
      if (!p || p.status !== "pending") return false
      p.status = status
      p.points = status === "approved" ? 25 : 0
      p.decided_at = now
      return true
    }),
    undoPhotoDecision: jest.fn(async (id: string, from: "approved" | "rejected") => {
      await tick()
      const p = photos.get(id)
      if (!p || p.status !== from) return false
      p.status = "pending"
      p.points = 0
      p.decided_at = null
      return true
    }),
    claimTakeBack: jest.fn(async (id: string, seen: number, amount: number) => {
      await tick()
      if (id !== state.review.id || state.review.points_taken_back !== seen) return false
      state.review.points_taken_back += amount
      return true
    }),
    releaseTakeBack: jest.fn(async (id: string, amount: number) => {
      await tick()
      if (id === state.review.id) {
        state.review.points_taken_back = Math.max(0, state.review.points_taken_back - amount)
      }
    }),
  }
}

/** Like the real adjustPoints: refuses to go below 0, returns the updated account. */
function fakeLoyalty(balance: number) {
  const state = { balance }
  return {
    state,
    getAccount: jest.fn(async () => {
      await tick()
      return { points_balance: state.balance }
    }),
    adjustPoints: jest.fn(async (_customerId: string, delta: number, _opts: { reason: string }) => {
      await tick()
      if (state.balance + delta < 0) {
        throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Adjustment would push balance below zero")
      }
      state.balance += delta
      return { points_balance: state.balance }
    }),
  }
}

function setup(photoList: ReviewPhotoDTO[], opts: { balance?: number; review?: Partial<ReviewDTO> } = {}) {
  const reviews = fakeReviews(makeReview(opts.review), photoList)
  const loyalty = fakeLoyalty(opts.balance ?? 125)
  const deleteObject = jest.fn(async (_key: string) => undefined)
  const sendPhotoApprovedEmail = jest.fn(async (_a: { customerId: string; pointsAdded: number; balance: number }) => undefined)
  const loadDisplayId = jest.fn(async (_orderId: string) => 1203)
  const logger = { error: jest.fn() }
  const deps = { reviews, loyalty, deleteObject, sendPhotoApprovedEmail, loadDisplayId, logger } as unknown as DecideDeps &
    TakeBackDeps
  return { reviews, loyalty, deleteObject, sendPhotoApprovedEmail, loadDisplayId, logger, deps }
}

const dressPhoto = makePhoto({ id: "ph_a", product_title: "Satin Midi Dress" })
const wrapPhoto = makePhoto({ id: "ph_b", product_title: "Wrap Dress" })

describe("decidePhotos", () => {
  it("approving 2 pending photos credits 25 each and sends one email for 50", async () => {
    const s = setup([dressPhoto, wrapPhoto])
    const result = await decidePhotos(s.deps, "rev_1", ["ph_a", "ph_b"], [], NOW)

    expect(result).toEqual({ approved: 2, rejected: 0, points: 50 })
    expect(s.loyalty.adjustPoints).toHaveBeenCalledTimes(2)
    expect(s.loyalty.adjustPoints).toHaveBeenCalledWith("cus_1", 25, { reason: "Review #1203 photo Satin Midi Dress" })
    expect(s.loyalty.adjustPoints).toHaveBeenCalledWith("cus_1", 25, { reason: "Review #1203 photo Wrap Dress" })
    expect(s.sendPhotoApprovedEmail).toHaveBeenCalledTimes(1)
    expect(s.sendPhotoApprovedEmail).toHaveBeenCalledWith({ customerId: "cus_1", pointsAdded: 50, balance: 175 })
    for (const id of ["ph_a", "ph_b"]) {
      expect(s.reviews.photos.get(id)).toMatchObject({ status: "approved", points: 25, decided_at: NOW })
    }
    expect(s.deleteObject).not.toHaveBeenCalled()
  })

  it("rejecting deletes the R2 object, marks it rejected and credits nothing", async () => {
    const s = setup([dressPhoto])
    const result = await decidePhotos(s.deps, "rev_1", [], ["ph_a"], NOW)

    expect(result).toEqual({ approved: 0, rejected: 1, points: 0 })
    expect(s.deleteObject).toHaveBeenCalledWith(dressPhoto.photo_key)
    expect(s.reviews.photos.get("ph_a")).toMatchObject({ status: "rejected", points: 0 })
    expect(s.loyalty.adjustPoints).not.toHaveBeenCalled()
    expect(s.sendPhotoApprovedEmail).not.toHaveBeenCalled()
  })

  it("approve one + reject one in the same save: one credit, one delete, one email", async () => {
    const s = setup([dressPhoto, wrapPhoto])
    const result = await decidePhotos(s.deps, "rev_1", ["ph_a"], ["ph_b"], NOW)
    expect(result).toEqual({ approved: 1, rejected: 1, points: 25 })
    expect(s.deleteObject).toHaveBeenCalledTimes(1)
    expect(s.deleteObject).toHaveBeenCalledWith(wrapPhoto.photo_key)
    expect(s.sendPhotoApprovedEmail).toHaveBeenCalledWith({ customerId: "cus_1", pointsAdded: 25, balance: 150 })
  })

  it("the same id in both lists is INVALID_DATA and changes nothing", async () => {
    const s = setup([dressPhoto])
    const err = await decidePhotos(s.deps, "rev_1", ["ph_a"], ["ph_a"], NOW).catch((e) => e)
    expect(err).toBeInstanceOf(MedusaError)
    expect(err.type).toBe(MedusaError.Types.INVALID_DATA)
    expect(s.reviews.decidePhoto).not.toHaveBeenCalled()
    expect(s.loyalty.adjustPoints).not.toHaveBeenCalled()
    expect(s.deleteObject).not.toHaveBeenCalled()
  })

  it("a photo of another review is INVALID_DATA and changes nothing", async () => {
    const s = setup([dressPhoto, makePhoto({ id: "ph_x", review_id: "rev_2" })])
    const err = await decidePhotos(s.deps, "rev_1", ["ph_a", "ph_x"], [], NOW).catch((e) => e)
    expect(err.type).toBe(MedusaError.Types.INVALID_DATA)
    expect(s.reviews.decidePhoto).not.toHaveBeenCalled()
    expect(s.loyalty.adjustPoints).not.toHaveBeenCalled()
  })

  it("an unknown review is NOT_FOUND", async () => {
    const s = setup([dressPhoto])
    const err = await decidePhotos(s.deps, "rev_nope", ["ph_a"], [], NOW).catch((e) => e)
    expect(err.type).toBe(MedusaError.Types.NOT_FOUND)
  })

  it("Review Focus 3: approving an already-approved photo credits nothing and sends no email", async () => {
    const s = setup([makePhoto({ id: "ph_a", status: "approved", points: 25, decided_at: NOW })])
    const result = await decidePhotos(s.deps, "rev_1", ["ph_a"], [], NOW)
    expect(result).toEqual({ approved: 0, rejected: 0, points: 0 })
    expect(s.loyalty.adjustPoints).not.toHaveBeenCalled()
    expect(s.sendPhotoApprovedEmail).not.toHaveBeenCalled()
  })

  it("Review Focus 3: rejecting an approved photo changes nothing (decided once)", async () => {
    const s = setup([makePhoto({ id: "ph_a", status: "approved", points: 25, decided_at: NOW })])
    const result = await decidePhotos(s.deps, "rev_1", [], ["ph_a"], NOW)
    expect(result).toEqual({ approved: 0, rejected: 0, points: 0 })
    expect(s.deleteObject).not.toHaveBeenCalled()
    expect(s.reviews.photos.get("ph_a")!.status).toBe("approved")
  })

  it("Review Focus 3: two staff approving at once (or a double click) credit once and email once", async () => {
    const s = setup([dressPhoto, wrapPhoto])
    const results = await Promise.all([
      decidePhotos(s.deps, "rev_1", ["ph_a", "ph_b"], [], NOW),
      decidePhotos(s.deps, "rev_1", ["ph_a", "ph_b"], [], NOW),
    ])
    expect(s.loyalty.adjustPoints).toHaveBeenCalledTimes(2)
    expect(new Set(s.loyalty.adjustPoints.mock.calls.map((c) => c[2].reason))).toEqual(
      new Set(["Review #1203 photo Satin Midi Dress", "Review #1203 photo Wrap Dress"]),
    )
    expect(results.reduce((sum, r) => sum + r.points, 0)).toBe(50)
    expect(s.loyalty.state.balance).toBe(175)
    // One email per call that credited something; the photos split between the calls at most.
    const emailed = s.sendPhotoApprovedEmail.mock.calls.reduce((sum, c) => sum + c[0].pointsAdded, 0)
    expect(emailed).toBe(50)
  })

  it("Review Focus 3: a double click on one photo credits once, emails once", async () => {
    const s = setup([dressPhoto])
    const results = await Promise.all([
      decidePhotos(s.deps, "rev_1", ["ph_a"], [], NOW),
      decidePhotos(s.deps, "rev_1", ["ph_a"], [], NOW),
    ])
    expect(s.loyalty.adjustPoints).toHaveBeenCalledTimes(1)
    expect(s.sendPhotoApprovedEmail).toHaveBeenCalledTimes(1)
    expect(results.map((r) => r.points).sort()).toEqual([0, 25])
  })

  it("approve and reject racing on one photo: exactly one wins", async () => {
    const s = setup([dressPhoto])
    const [a, r] = await Promise.all([
      decidePhotos(s.deps, "rev_1", ["ph_a"], [], NOW),
      decidePhotos(s.deps, "rev_1", [], ["ph_a"], NOW),
    ])
    expect(a.approved + r.rejected).toBe(1)
    const status = s.reviews.photos.get("ph_a")!.status
    if (status === "approved") {
      expect(s.deleteObject).not.toHaveBeenCalled()
      expect(s.loyalty.adjustPoints).toHaveBeenCalledTimes(1)
    } else {
      expect(s.deleteObject).toHaveBeenCalledTimes(1)
      expect(s.loyalty.adjustPoints).not.toHaveBeenCalled()
    }
  })

  it("shared photo key: rejecting one keeps the object while another non-rejected photo uses it", async () => {
    const shared = "reviews/order_1/ffffffffffffffffffffffffffffffff.jpg"
    const s = setup([
      makePhoto({ id: "ph_a", photo_key: shared }),
      makePhoto({ id: "ph_b", photo_key: shared, product_title: "Wrap Dress" }),
    ])
    await decidePhotos(s.deps, "rev_1", ["ph_b"], ["ph_a"], NOW)
    expect(s.deleteObject).not.toHaveBeenCalled()
    expect(s.reviews.photos.get("ph_a")!.status).toBe("rejected")

    const t = setup([
      makePhoto({ id: "ph_a", photo_key: shared }),
      makePhoto({ id: "ph_b", photo_key: shared }),
    ])
    await decidePhotos(t.deps, "rev_1", [], ["ph_a"], NOW)
    expect(t.deleteObject).not.toHaveBeenCalled() // ph_b is still pending
    await decidePhotos(t.deps, "rev_1", [], ["ph_b"], NOW)
    expect(t.deleteObject).toHaveBeenCalledTimes(1) // the last user of the key is gone
    expect(t.deleteObject).toHaveBeenCalledWith(shared)
  })

  it("shared photo key: rejecting both in one save deletes the object once", async () => {
    const shared = "reviews/order_1/ffffffffffffffffffffffffffffffff.jpg"
    const s = setup([
      makePhoto({ id: "ph_a", photo_key: shared }),
      makePhoto({ id: "ph_b", photo_key: shared }),
    ])
    const result = await decidePhotos(s.deps, "rev_1", [], ["ph_a", "ph_b"], NOW)
    expect(result.rejected).toBe(2)
    expect(s.deleteObject).toHaveBeenCalledTimes(1)
  })

  it("a failed credit puts the photo back to pending (a retry credits it) and the error surfaces", async () => {
    const s = setup([dressPhoto, wrapPhoto])
    s.loyalty.adjustPoints.mockImplementationOnce(async () => {
      throw new Error("db down")
    })
    const err = await decidePhotos(s.deps, "rev_1", ["ph_a", "ph_b"], [], NOW).catch((e) => e)
    expect(err.message).toBe("db down")
    expect(s.reviews.photos.get("ph_a")).toMatchObject({ status: "pending", points: 0, decided_at: null })
    expect(s.reviews.photos.get("ph_b")).toMatchObject({ status: "approved", points: 25 })
    // What did go in is still announced.
    expect(s.sendPhotoApprovedEmail).toHaveBeenCalledWith({ customerId: "cus_1", pointsAdded: 25, balance: 150 })

    const retry = await decidePhotos(s.deps, "rev_1", ["ph_a", "ph_b"], [], NOW)
    expect(retry).toEqual({ approved: 1, rejected: 0, points: 25 })
    expect(s.loyalty.state.balance).toBe(175)
  })

  it("a failed R2 delete puts the photo back to pending so a retry deletes it", async () => {
    const s = setup([dressPhoto])
    s.deleteObject.mockRejectedValueOnce(new Error("R2 down"))
    const err = await decidePhotos(s.deps, "rev_1", [], ["ph_a"], NOW).catch((e) => e)
    expect(err.message).toBe("R2 down")
    expect(s.reviews.photos.get("ph_a")!.status).toBe("pending")

    const retry = await decidePhotos(s.deps, "rev_1", [], ["ph_a"], NOW)
    expect(retry.rejected).toBe(1)
    expect(s.deleteObject).toHaveBeenCalledTimes(2)
  })

  it("a failed email doesn't fail the save (the points are in), it is logged", async () => {
    const s = setup([dressPhoto])
    s.sendPhotoApprovedEmail.mockRejectedValueOnce(new Error("Resend down"))
    const result = await decidePhotos(s.deps, "rev_1", ["ph_a"], [], NOW)
    expect(result).toEqual({ approved: 1, rejected: 0, points: 25 })
    expect(s.logger.error).toHaveBeenCalledTimes(1)
  })
})

describe("takeBackReviewPoints", () => {
  const approved = makePhoto({ id: "ph_a", status: "approved", points: 25, decided_at: NOW })
  const pending = makePhoto({ id: "ph_b" })
  const rejected = makePhoto({ id: "ph_c", status: "rejected" })

  it("words 25 + one approved photo 25, balance 175: takes 50 in one adjustment", async () => {
    const s = setup([approved, pending, rejected], { balance: 175 })
    const result = await takeBackReviewPoints(s.deps, "rev_1")
    expect(result).toEqual({ taken: 50 })
    expect(s.loyalty.adjustPoints).toHaveBeenCalledTimes(1)
    expect(s.loyalty.adjustPoints).toHaveBeenCalledWith("cus_1", -50, { reason: "Review #1203 taken back" })
    expect(s.reviews.state.review.points_taken_back).toBe(50)
  })

  it("Review Focus 4: balance 30 takes 30; a second call at balance 0 takes nothing", async () => {
    const s = setup([approved, pending], { balance: 30 })
    expect(await takeBackReviewPoints(s.deps, "rev_1")).toEqual({ taken: 30 })
    expect(s.loyalty.adjustPoints).toHaveBeenCalledWith("cus_1", -30, { reason: "Review #1203 taken back" })
    expect(s.reviews.state.review.points_taken_back).toBe(30)
    expect(s.loyalty.state.balance).toBe(0)

    expect(await takeBackReviewPoints(s.deps, "rev_1")).toEqual({ taken: 0 })
    expect(s.loyalty.adjustPoints).toHaveBeenCalledTimes(1)
  })

  it("Review Focus 4: pending photos are never counted", async () => {
    const s = setup([pending, makePhoto({ id: "ph_d" })], { balance: 500 })
    expect(await takeBackReviewPoints(s.deps, "rev_1")).toEqual({ taken: 25 })
    expect(s.loyalty.adjustPoints).toHaveBeenCalledWith("cus_1", -25, { reason: "Review #1203 taken back" })
  })

  it("everything already taken back: nothing to take", async () => {
    const s = setup([approved], { balance: 500, review: { points_taken_back: 50 } })
    expect(await takeBackReviewPoints(s.deps, "rev_1")).toEqual({ taken: 0 })
    expect(s.loyalty.adjustPoints).not.toHaveBeenCalled()
  })

  it("a double click takes once", async () => {
    const s = setup([approved], { balance: 175 })
    const results = await Promise.all([takeBackReviewPoints(s.deps, "rev_1"), takeBackReviewPoints(s.deps, "rev_1")])
    expect(results.map((r) => r.taken).sort((a, b) => a - b)).toEqual([0, 50])
    expect(s.loyalty.adjustPoints).toHaveBeenCalledTimes(1)
    expect(s.loyalty.state.balance).toBe(125)
    expect(s.reviews.state.review.points_taken_back).toBe(50)
  })

  it("a failed adjustment rolls points_taken_back back and rethrows", async () => {
    const s = setup([approved], { balance: 175 })
    s.loyalty.adjustPoints.mockImplementationOnce(async () => {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Adjustment would push balance below zero")
    })
    const err = await takeBackReviewPoints(s.deps, "rev_1").catch((e) => e)
    expect(err.type).toBe(MedusaError.Types.NOT_ALLOWED)
    expect(s.reviews.state.review.points_taken_back).toBe(0)
  })

  it("an unknown review is NOT_FOUND", async () => {
    const s = setup([approved])
    const err = await takeBackReviewPoints(s.deps, "rev_nope").catch((e) => e)
    expect(err.type).toBe(MedusaError.Types.NOT_FOUND)
  })
})

// ---------------------------------------------------------------------------
// Loaders (one source for the staff list and the email job)
// ---------------------------------------------------------------------------

const rawOrder = (over: Record<string, unknown> = {}) => ({
  id: "order_1",
  display_id: 1203,
  status: "pending",
  email: "anais@example.com",
  created_at: new Date("2026-11-20T08:00:00.000Z"),
  metadata: { cart_type: "default", delivery_method: "Home Delivery", delivery_date: "2026-11-24" },
  fulfillments: [{ created_at: new Date("2026-11-25T06:00:00.000Z"), delivered_at: null, canceled_at: null }],
  shipping_address: { first_name: "Anaïs", last_name: "Lebon", phone: " +230 5700 0000 " },
  items: [
    { title: "Satin Midi Dress", thumbnail: "https://cdn/a.jpg", product_id: "prod_a" },
    { title: "Silk Teddy", thumbnail: "https://cdn/t.jpg", product_id: "prod_ad" },
  ],
  ...over,
})
const rawDress = { id: "prod_a", metadata: null, categories: [{ handle: "dresses", parent_category: { handle: "clothing" } }] }
const rawTeddy = { id: "prod_ad", metadata: null, categories: [{ handle: "teddies", parent_category: { handle: "intimates" } }] }

function fakeQuery(entities: Record<string, any[]>) {
  return {
    graph: jest.fn(async (input: any) => {
      const rows = entities[input.entity]
      if (!rows) throw new Error(`unexpected entity ${input.entity}`)
      const ids = input.filters?.id
      return { data: Array.isArray(ids) ? rows.filter((r) => ids.includes(r.id)) : rows }
    }),
  }
}

describe("loadQueueRows", () => {
  function queueSetup(orders: any[], opts: { requests?: any[]; reviews?: any[]; reasons?: string[] } = {}) {
    const query = fakeQuery({ order: orders, product: [rawDress, rawTeddy] })
    const reviews = {
      listReviewRequests: jest.fn(async () => opts.requests ?? []),
      listReviews: jest.fn(async () => opts.reviews ?? []),
    }
    const loyalty = {
      listLoyaltyTransactions: jest.fn(async () => (opts.reasons ?? []).map((reason) => ({ reason }))),
    }
    return { query, reviews, loyalty, deps: { query, reviews, loyalty } as any }
  }

  it("loads 60 days of non-draft orders, all products in one query, and builds the rows", async () => {
    const second = rawOrder({
      id: "order_2",
      display_id: 1204,
      items: [{ title: "Satin Midi Dress", thumbnail: null, product_id: "prod_a" }],
    })
    const s = queueSetup([rawOrder(), second])
    const { rows, orders } = await loadQueueRows(s.deps, NOW)

    const orderCall = s.query.graph.mock.calls.find((c: any[]) => c[0].entity === "order")![0]
    expect(orderCall.filters).toEqual({
      created_at: { $gte: new Date(NOW.getTime() - 60 * DAY).toISOString() },
      is_draft_order: false,
    })
    expect(orderCall.fields).toEqual(
      expect.arrayContaining([
        "email",
        "created_at",
        "metadata",
        "shipping_address.phone",
        "shipping_address.first_name",
        "items.thumbnail",
        "items.product_id",
        "fulfillments.created_at",
        "fulfillments.delivered_at",
        "fulfillments.canceled_at",
      ]),
    )
    const productCalls = s.query.graph.mock.calls.filter((c: any[]) => c[0].entity === "product")
    expect(productCalls).toHaveLength(1)
    expect(productCalls[0][0].filters.id).toEqual(["prod_a", "prod_ad"])

    expect(s.reviews.listReviewRequests).toHaveBeenCalledWith({ order_id: ["order_1", "order_2"] })
    expect(rows.map((r) => r.order_id)).toEqual(["order_1", "order_2"])
    expect(rows[0]).toMatchObject({
      name: "Anaïs Lebon",
      phone: "+230 5700 0000",
      email: "anais@example.com",
      website: true,
      kind: "private",
      items: ["Satin Midi Dress", "Discreet item"],
      due_date: "2026-11-26",
    })
    // The job needs each row's order with its items and thumbnails.
    const o1 = orders.get("order_1")!
    expect(o1.items.map((i) => i.thumbnail)).toEqual(["https://cdn/a.jpg", "https://cdn/t.jpg"])
    expect(o1.created_at).toBe("2026-11-20T08:00:00.000Z")
    expect(o1.metadata).toMatchObject({ cart_type: "default" })
    expect([...orders.keys()]).toEqual(["order_1", "order_2"])
  })

  it("drops reviewed, skipped and hand-settled orders; the map only holds row orders", async () => {
    const s = queueSetup(
      [rawOrder(), rawOrder({ id: "order_2", display_id: 1204 }), rawOrder({ id: "order_3", display_id: 1205 })],
      {
        reviews: [{ order_id: "order_1" }],
        requests: [{ ...request({ id: "revreq_2", order_id: "order_2", token: "tok_2" }), skipped_at: new Date() }],
        reasons: ["[admin:user_01] As worn by you #1205"],
      },
    )
    const { rows, orders } = await loadQueueRows(s.deps, NOW)
    expect(rows).toEqual([])
    expect(orders.size).toBe(0)
    const [filters] = (s.loyalty.listLoyaltyTransactions.mock.calls[0] as any[]) ?? []
    expect(filters).toMatchObject({ type: "adjustment", reason: { $ilike: "%as worn by you%" } })
  })

  it("justDelivered: true adds orders marked delivered today; the default leaves them out", async () => {
    const today = rawOrder({ id: "order_2", display_id: 1204, fulfillments: [{ created_at: NOW.toISOString() }] })
    const s = queueSetup([rawOrder(), today])
    expect((await loadQueueRows(s.deps, NOW)).rows.map((r) => r.order_id)).toEqual(["order_1"])
    const { rows, orders } = await loadQueueRows(s.deps, NOW, { justDelivered: true })
    expect(rows.map((r) => [r.order_id, r.just_delivered])).toEqual([
      ["order_1", false],
      ["order_2", true],
    ])
    expect([...orders.keys()]).toEqual(["order_1", "order_2"])
  })

  it("no orders: no further queries", async () => {
    const s = queueSetup([])
    expect(await loadQueueRows(s.deps, NOW)).toEqual({ rows: [], orders: new Map() })
    expect(s.query.graph).toHaveBeenCalledTimes(1)
    expect(s.reviews.listReviewRequests).not.toHaveBeenCalled()
  })
})

describe("loadStaffReviews", () => {
  const OLD_BASE = process.env.R2_PUBLIC_URL
  beforeEach(() => {
    process.env.R2_PUBLIC_URL = "https://media.example.com/"
  })
  afterAll(() => {
    process.env.R2_PUBLIC_URL = OLD_BASE
  })

  const reviewRows = [
    makeReview({ id: "rev_new", order_id: "order_2", request_id: "revreq_2", customer_id: "cus_2", created_at: new Date("2026-11-27T08:00:00Z") }),
    makeReview({ id: "rev_old", order_id: "order_1", request_id: "revreq_1", customer_id: "cus_1", words_points: 50, created_at: new Date("2026-11-20T08:00:00Z") }),
  ]
  const photoRows = [
    makePhoto({ id: "ph_1", review_id: "rev_new", status: "pending" }),
    makePhoto({ id: "ph_2", review_id: "rev_new", status: "rejected" }),
  ]

  function staffSetup() {
    const query = fakeQuery({
      order: [
        {
          id: "order_1",
          display_id: 1203,
          email: "dm-1@dollupboutique.local",
          shipping_address: { first_name: " Anaïs ", last_name: "Lebon", phone: " +230 5700 0000 " },
        },
        // A website order with no shipping address (or blank fields): nulls, never "".
        { id: "order_2", display_id: 1204, email: "web@example.com", shipping_address: { first_name: "", phone: null } },
      ],
      customer: [{ id: "cus_1", email: "anais@example.com" }],
    })
    const reviews = {
      listReviews: jest.fn(async (filters: Record<string, unknown> = {}) =>
        reviewRows.filter((r) => matches(r as any, filters)),
      ),
      listReviewPhotos: jest.fn(async (filters: Record<string, unknown> = {}) =>
        photoRows.filter((p) => matches(p as any, filters)),
      ),
      listReviewRequests: jest.fn(async () => [
        request({ id: "revreq_1", order_id: "order_1", kind: "words" as ReviewKind }),
        request({ id: "revreq_2", order_id: "order_2", kind: "photo" }),
      ]),
    }
    return { query, reviews, deps: { query, reviews } as any }
  }

  it("all: newest first with photos, urls, kind, consents and the to-check count", async () => {
    const s = staffSetup()
    const result = await loadStaffReviews(s.deps, "all")
    expect(s.reviews.listReviews).toHaveBeenCalledWith({}, expect.objectContaining({ order: { created_at: "DESC" } }))
    expect(result.to_check).toBe(1)
    expect(result.reviews.map((r) => r.id)).toEqual(["rev_new", "rev_old"])
    expect(result.reviews[0]).toMatchObject({
      id: "rev_new",
      display_id: 1204,
      email: "web@example.com", // no account email found: the order's
      kind: "photo",
      consent_website: true,
      consent_stories: true,
      words_points: 25,
      points_taken_back: 0,
      created_at: "2026-11-27T08:00:00.000Z",
    })
    expect(result.reviews[0].photos).toEqual([
      {
        id: "ph_1",
        product_title: "Satin Midi Dress",
        url: `https://media.example.com/${photoRows[0].photo_key}`,
        status: "pending",
        points: 0,
      },
      { id: "ph_2", product_title: "Satin Midi Dress", url: null, status: "rejected", points: 0 },
    ])
    // The account that got the points, not the DM placeholder on the order.
    expect(result.reviews[1]).toMatchObject({ display_id: 1203, email: "anais@example.com", kind: "words", photos: [] })
  })

  it("phone and first name come from the order's shipping address, in the same order query", async () => {
    const s = staffSetup()
    const result = await loadStaffReviews(s.deps, "all")
    expect(result.reviews.find((r) => r.id === "rev_old")).toMatchObject({ phone: "+230 5700 0000", first_name: "Anaïs" })
    expect(result.reviews.find((r) => r.id === "rev_new")).toMatchObject({ phone: null, first_name: null })

    const orderCalls = s.query.graph.mock.calls.filter((c: any[]) => c[0].entity === "order")
    expect(orderCalls).toHaveLength(1)
    expect(orderCalls[0][0].fields).toEqual(
      expect.arrayContaining(["display_id", "email", "shipping_address.phone", "shipping_address.first_name"]),
    )
  })

  it("to_check: only reviews with a pending photo", async () => {
    const s = staffSetup()
    const result = await loadStaffReviews(s.deps, "to_check")
    expect(result.reviews.map((r) => r.id)).toEqual(["rev_new"])
    expect(result.to_check).toBe(1)
  })
})
