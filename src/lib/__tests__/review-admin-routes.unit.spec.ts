const mockDelete = jest.fn(async (_key: string) => undefined)
// Lazy: jest.mock is hoisted above the const, so the factory must not read it eagerly.
jest.mock("../sourcing/r2-upload", () => ({
  deletePublicObject: (key: string) => mockDelete(key),
}))

import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { GET as GET_REVIEWS } from "../../api/admin/reviews/route"
import { GET as GET_QUEUE } from "../../api/admin/reviews/queue/route"
import { POST as POST_REQUEST } from "../../api/admin/reviews/requests/route"
import { POST as POST_REMIND } from "../../api/admin/reviews/requests/[id]/remind/route"
import { POST as POST_SKIP } from "../../api/admin/reviews/requests/[id]/skip/route"
import { POST as POST_PHOTOS } from "../../api/admin/reviews/[id]/photos/route"
import { POST as POST_TAKE_BACK } from "../../api/admin/reviews/[id]/take-back/route"
import { LOYALTY_MODULE } from "../../modules/loyalty"
import { REVIEW_MODULE } from "../../modules/review"
import { reviewLink } from "../review-rules"

function makeRes() {
  const res: any = {}
  res.status = jest.fn(() => res)
  res.json = jest.fn(() => res)
  return res
}

const NOW = Date.now()
const rawOrder = {
  id: "order_1",
  display_id: 1203,
  status: "pending",
  email: "dm-1@dollupboutique.local",
  created_at: new Date(NOW - 5 * 86_400_000),
  metadata: { source: "dm_admin" },
  shipping_address: { first_name: "Anaïs", last_name: "Lebon", phone: "+230 5700 0000" },
  items: [{ title: "Satin Midi Dress", thumbnail: null, product_id: "prod_a" }],
}
const product = { id: "prod_a", metadata: null, categories: [{ handle: "dresses", parent_category: null }] }

function requestRow(over: Record<string, unknown> = {}) {
  return {
    id: "revreq_1",
    order_id: "order_1",
    token: "tok_1",
    kind: "photo",
    expires_at: new Date(NOW + 20 * 86_400_000),
    asked_at: null,
    asked_via: null,
    reminded_at: null,
    skipped_at: null,
    used_at: null,
    ...over,
  }
}

function makeScope(opts: { requests?: any[]; photos?: any[] } = {}) {
  const requests = opts.requests ?? []
  const photos = new Map<string, any>((opts.photos ?? []).map((p) => [p.id, { ...p }]))
  const review = {
    id: "rev_1",
    order_id: "order_1",
    request_id: "revreq_1",
    customer_id: "cus_1",
    words: null,
    words_points: 25,
    consent_website: true,
    consent_stories: true,
    points_taken_back: 0,
    created_at: new Date(NOW),
  }
  const reviews = {
    listReviewRequests: jest.fn(async (f: any = {}) =>
      requests.filter((r) => (f.id ? [f.id].flat().includes(r.id) : true) && (f.order_id ? [f.order_id].flat().includes(r.order_id) : true)),
    ),
    listReviews: jest.fn(async (f: any = {}) => (!f.id || [f.id].flat().includes(review.id) ? [{ ...review }] : [])),
    listReviewPhotos: jest.fn(async (f: any = {}) =>
      [...photos.values()].filter((p) =>
        Object.entries(f).every(([k, v]) => (Array.isArray(v) ? v.includes(p[k]) : p[k] === v)),
      ),
    ),
    getOrCreateRequest: jest.fn(async (orderId: string, kind: string) => requestRow({ order_id: orderId, kind })),
    markAsked: jest.fn(async () => undefined),
    markReminded: jest.fn(async () => undefined),
    skipRequest: jest.fn(async () => undefined),
    decidePhoto: jest.fn(async (id: string, status: string) => {
      const p = photos.get(id)
      if (!p || p.status !== "pending") return false
      p.status = status
      return true
    }),
    undoPhotoDecision: jest.fn(async () => true),
    claimTakeBack: jest.fn(async () => true),
    releaseTakeBack: jest.fn(async () => undefined),
  }
  const loyalty = {
    adjustPoints: jest.fn(async () => ({ points_balance: 150 })),
    getAccount: jest.fn(async () => ({ points_balance: 125 })),
    listLoyaltyTransactions: jest.fn(async () => []),
  }
  const query = {
    graph: jest.fn(async (input: any) => {
      if (input.entity === "product") return { data: [product] }
      if (input.entity === "customer") return { data: [] }
      if (input.entity === "order") {
        const ids = input.filters?.id
        if (ids === undefined) return { data: [rawOrder] }
        return { data: [ids].flat().includes("order_1") ? [rawOrder] : [] }
      }
      throw new Error(`unexpected entity ${input.entity}`)
    }),
  }
  const logger = { error: jest.fn() }
  const scope = {
    resolve: (key: unknown) => {
      if (key === REVIEW_MODULE) return reviews
      if (key === LOYALTY_MODULE) return loyalty
      if (key === ContainerRegistrationKeys.QUERY) return query
      if (key === "logger") return logger
      throw new Error(`unexpected resolve ${String(key)}`)
    },
  }
  return { reviews, loyalty, query, logger, scope, photos }
}

beforeEach(() => mockDelete.mockClear())

describe("GET /admin/reviews", () => {
  it("400 for an unknown filter", async () => {
    const s = makeScope()
    const res = makeRes()
    await GET_REVIEWS({ query: { filter: "nope" }, scope: s.scope } as any, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith({ message: "filter must be to_check or all" })
  })

  it("lists reviews with the to-check count", async () => {
    const s = makeScope({ photos: [{ id: "ph_1", review_id: "rev_1", status: "pending", product_title: "Dress", photo_key: "k", points: 0 }] })
    const res = makeRes()
    await GET_REVIEWS({ query: {}, scope: s.scope } as any, res)
    const body = res.json.mock.calls[0][0]
    expect(body.to_check).toBe(1)
    expect(body.reviews).toHaveLength(1)
    expect(body.reviews[0]).toMatchObject({
      id: "rev_1",
      display_id: 1203,
      consent_website: true,
      consent_stories: true,
      // For "Ask for Facebook" (WhatsApp): from the order's shipping address.
      phone: "+230 5700 0000",
      first_name: "Anaïs",
    })
  })
})

describe("GET /admin/reviews/queue", () => {
  it("returns { rows } from the shared loader", async () => {
    const s = makeScope()
    const res = makeRes()
    await GET_QUEUE({ query: {}, scope: s.scope } as any, res)
    expect(res.json).toHaveBeenCalledWith({ rows: expect.any(Array) })
    expect(s.query.graph.mock.calls[0][0]).toMatchObject({ entity: "order", filters: { is_draft_order: false } })
  })

  it("includes an order marked delivered today, flagged just_delivered (staff can ask early)", async () => {
    const s = makeScope()
    // order_2: the fake scope has a review on order_1.
    const delivered = {
      ...rawOrder,
      id: "order_2",
      display_id: 1204,
      metadata: { source: "dm_admin", delivery_method: "Home Delivery" },
      fulfillments: [{ created_at: new Date(NOW) }],
    }
    s.query.graph.mockImplementationOnce(async () => ({ data: [delivered] }))
    const res = makeRes()
    await GET_QUEUE({ query: {}, scope: s.scope } as any, res)
    const { rows } = (res.json as jest.Mock).mock.calls[0][0]
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ order_id: "order_2", just_delivered: true, by_post: false })
  })
})

describe("POST /admin/reviews/requests", () => {
  const cases: [string, unknown, string][] = [
    ["no order_id", { via: "whatsapp" }, "order_id is required"],
    ["a bad via", { order_id: "order_1", via: "email" }, "via must be whatsapp or copy"],
    ["no body", undefined, "order_id is required"],
  ]
  it.each(cases)("400 for %s", async (_name, body, message) => {
    const s = makeScope()
    const res = makeRes()
    await POST_REQUEST({ body, scope: s.scope } as any, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith({ message })
    expect(s.reviews.getOrCreateRequest).not.toHaveBeenCalled()
  })

  it("404 for an unknown order", async () => {
    const s = makeScope()
    const res = makeRes()
    await POST_REQUEST({ body: { order_id: "order_x", via: "copy" }, scope: s.scope } as any, res)
    expect(res.status).toHaveBeenCalledWith(404)
    expect(res.json).toHaveBeenCalledWith({ message: "Order not found" })
  })

  it("creates (or reuses) the request with the order's kind, marks it asked, returns the link", async () => {
    const s = makeScope()
    const res = makeRes()
    await POST_REQUEST({ body: { order_id: "order_1", via: "whatsapp" }, scope: s.scope } as any, res)
    expect(s.reviews.getOrCreateRequest).toHaveBeenCalledWith("order_1", "photo")
    expect(s.reviews.markAsked).toHaveBeenCalledWith("revreq_1", "whatsapp")
    expect(res.json).toHaveBeenCalledWith({ request_id: "revreq_1", link: reviewLink("tok_1") })
  })
})

describe("POST /admin/reviews/requests/:id/remind", () => {
  it("404 for an unknown request", async () => {
    const s = makeScope()
    const res = makeRes()
    await POST_REMIND({ params: { id: "revreq_x" }, body: {}, scope: s.scope } as any, res)
    expect(res.status).toHaveBeenCalledWith(404)
  })

  it("409 when the link was never sent", async () => {
    const s = makeScope({ requests: [requestRow()] })
    const res = makeRes()
    await POST_REMIND({ params: { id: "revreq_1" }, body: {}, scope: s.scope } as any, res)
    expect(res.status).toHaveBeenCalledWith(409)
    expect(s.reviews.markReminded).not.toHaveBeenCalled()
  })

  it("marks it reminded once and returns the link", async () => {
    const s = makeScope({ requests: [requestRow({ asked_at: new Date(NOW - 5 * 86_400_000), asked_via: "whatsapp" })] })
    const res = makeRes()
    await POST_REMIND({ params: { id: "revreq_1" }, body: {}, scope: s.scope } as any, res)
    expect(s.reviews.markReminded).toHaveBeenCalledWith("revreq_1")
    expect(res.json).toHaveBeenCalledWith({ request_id: "revreq_1", link: reviewLink("tok_1") })
  })

  it("a second remind keeps the first date", async () => {
    const s = makeScope({
      requests: [requestRow({ asked_at: new Date(NOW - 5 * 86_400_000), reminded_at: new Date(NOW - 86_400_000) })],
    })
    const res = makeRes()
    await POST_REMIND({ params: { id: "revreq_1" }, body: {}, scope: s.scope } as any, res)
    expect(s.reviews.markReminded).not.toHaveBeenCalled()
    expect(res.json).toHaveBeenCalledWith({ request_id: "revreq_1", link: reviewLink("tok_1") })
  })
})

describe("POST /admin/reviews/requests/:id/skip", () => {
  it("skips an existing request", async () => {
    const s = makeScope({ requests: [requestRow()] })
    const res = makeRes()
    await POST_SKIP({ params: { id: "revreq_1" }, body: {}, scope: s.scope } as any, res)
    expect(s.reviews.skipRequest).toHaveBeenCalledWith("revreq_1")
    expect(res.json).toHaveBeenCalledWith({ request_id: "revreq_1" })
  })

  it("no request yet: creates it from body.order_id, then skips it", async () => {
    const s = makeScope()
    const res = makeRes()
    await POST_SKIP({ params: { id: "new" }, body: { order_id: "order_1" }, scope: s.scope } as any, res)
    expect(s.reviews.getOrCreateRequest).toHaveBeenCalledWith("order_1", "photo")
    expect(s.reviews.skipRequest).toHaveBeenCalledWith("revreq_1")
    expect(s.reviews.markAsked).not.toHaveBeenCalled()
  })

  it("404 when there is no request and no order_id", async () => {
    const s = makeScope()
    const res = makeRes()
    await POST_SKIP({ params: { id: "revreq_x" }, body: {}, scope: s.scope } as any, res)
    expect(res.status).toHaveBeenCalledWith(404)
    expect(s.reviews.skipRequest).not.toHaveBeenCalled()
  })

  it("400 when order_id doesn't match the request", async () => {
    const s = makeScope({ requests: [requestRow()] })
    const res = makeRes()
    await POST_SKIP({ params: { id: "revreq_1" }, body: { order_id: "order_2" }, scope: s.scope } as any, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(s.reviews.skipRequest).not.toHaveBeenCalled()
  })
})

describe("POST /admin/reviews/:id/photos", () => {
  const photo = { id: "ph_1", review_id: "rev_1", status: "pending", product_title: "Satin Midi Dress", photo_key: "reviews/order_1/k.jpg", points: 0 }

  const bad: [string, unknown, string][] = [
    ["approve not a list", { approve: "ph_1" }, "approve and reject must be lists of photo ids"],
    ["a non-string id", { approve: [1] }, "approve and reject must be lists of photo ids"],
    ["an empty id", { reject: [""] }, "approve and reject must be lists of photo ids"],
    ["nothing to save", { approve: [], reject: [] }, "Approve or reject at least one photo"],
  ]
  it.each(bad)("400 for %s", async (_name, body, message) => {
    const s = makeScope({ photos: [photo] })
    const res = makeRes()
    await POST_PHOTOS({ params: { id: "rev_1" }, body, scope: s.scope } as any, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith({ message })
    expect(s.reviews.decidePhoto).not.toHaveBeenCalled()
  })

  it("400 for the same id in both lists", async () => {
    const s = makeScope({ photos: [photo] })
    const res = makeRes()
    await POST_PHOTOS({ params: { id: "rev_1" }, body: { approve: ["ph_1"], reject: ["ph_1"] }, scope: s.scope } as any, res)
    expect(res.status).toHaveBeenCalledWith(400)
  })

  it("approve: credits with the order number in the reason", async () => {
    const s = makeScope({ photos: [photo] })
    const res = makeRes()
    await POST_PHOTOS({ params: { id: "rev_1" }, body: { approve: ["ph_1"] }, scope: s.scope } as any, res)
    expect(s.loyalty.adjustPoints).toHaveBeenCalledWith("cus_1", 25, { reason: "Review #1203 photo Satin Midi Dress" })
    expect(res.json).toHaveBeenCalledWith({ approved: 1, rejected: 0, points: 25 })
  })

  it("reject: deletes the R2 object", async () => {
    const s = makeScope({ photos: [photo] })
    const res = makeRes()
    await POST_PHOTOS({ params: { id: "rev_1" }, body: { reject: ["ph_1"] }, scope: s.scope } as any, res)
    expect(mockDelete).toHaveBeenCalledWith("reviews/order_1/k.jpg")
    expect(res.json).toHaveBeenCalledWith({ approved: 0, rejected: 1, points: 0 })
  })
})

describe("POST /admin/reviews/:id/take-back", () => {
  it("returns { taken }", async () => {
    const s = makeScope()
    const res = makeRes()
    await POST_TAKE_BACK({ params: { id: "rev_1" }, body: {}, scope: s.scope } as any, res)
    expect(s.loyalty.adjustPoints).toHaveBeenCalledWith("cus_1", -25, { reason: "Review #1203 taken back" })
    expect(res.json).toHaveBeenCalledWith({ taken: 25 })
  })

  it("404 for an unknown review", async () => {
    const s = makeScope()
    const res = makeRes()
    await POST_TAKE_BACK({ params: { id: "rev_x" }, body: {}, scope: s.scope } as any, res)
    expect(res.status).toHaveBeenCalledWith(404)
  })
})
