const mockUpload = jest.fn(async (_input: unknown) => "https://r2/x")
// Lazy: jest.mock is hoisted above the const, so the factory must not read it eagerly.
jest.mock("../sourcing/r2-upload", () => ({
  uploadPublicObject: (input: unknown) => mockUpload(input),
}))

import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { GET, POST } from "../../api/store/reviews/[token]/route"
import { POST as POST_PHOTO } from "../../api/store/reviews/[token]/photo/route"
import { LOYALTY_MODULE } from "../../modules/loyalty"
import { REVIEW_MODULE } from "../../modules/review"

function makeRes() {
  const res: any = {}
  res.status = jest.fn(() => res)
  res.json = jest.fn(() => res)
  return res
}

const request = {
  id: "revreq_1",
  order_id: "order_1",
  token: "tok_1",
  kind: "photo",
  expires_at: new Date(Date.now() + 86_400_000),
  used_at: null,
}
const order = {
  id: "order_1",
  display_id: 1203,
  status: "pending",
  shipping_address: { first_name: "Anaïs", last_name: "Lebon" },
  items: [{ title: "Satin Midi Dress", thumbnail: null, product_id: "prod_a" }],
}
const product = { id: "prod_a", metadata: null, categories: [{ handle: "dresses", parent_category: null }] }

function makeScope() {
  const reviews = {
    getRequestByToken: jest.fn(async (t: string) => (t === "tok_1" ? { ...request } : null)),
    claimRequest: jest.fn(),
  }
  const loyalty = { adjustPoints: jest.fn() }
  const query = {
    graph: jest.fn(async (input: any) => ({ data: input.entity === "order" ? [order] : [product] })),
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
  return { reviews, loyalty, query, scope }
}

beforeEach(() => mockUpload.mockClear())

describe("store review routes", () => {
  it("GET: unknown token is 404 with the expired message", async () => {
    const s = makeScope()
    const res = makeRes()
    await GET({ params: { token: "nope" }, scope: s.scope } as any, res)
    expect(res.status).toHaveBeenCalledWith(404)
    expect(res.json).toHaveBeenCalledWith({ message: "This link has expired" })
  })

  it("GET: open link returns the public view without sign-in", async () => {
    const s = makeScope()
    const res = makeRes()
    await GET({ params: { token: "tok_1" }, scope: s.scope } as any, res)
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ display_id: 1203, status: "open", kind: "photo" }),
    )
  })

  it("POST submit: 401 when not signed in, nothing touched", async () => {
    const s = makeScope()
    const res = makeRes()
    await POST({ params: { token: "tok_1" }, body: { words: "x".repeat(20) }, scope: s.scope } as any, res)
    expect(res.status).toHaveBeenCalledWith(401)
    expect(res.json).toHaveBeenCalledWith({ message: "Please log in first." })
    expect(s.reviews.getRequestByToken).not.toHaveBeenCalled()
    expect(s.reviews.claimRequest).not.toHaveBeenCalled()
  })

  it("POST photo: 401 when not signed in, nothing uploaded", async () => {
    const s = makeScope()
    const res = makeRes()
    await POST_PHOTO({ params: { token: "tok_1" }, body: {}, scope: s.scope } as any, res)
    expect(res.status).toHaveBeenCalledWith(401)
    expect(mockUpload).not.toHaveBeenCalled()
  })

  it("POST photo: uploads under the order prefix and returns the key", async () => {
    const s = makeScope()
    const res = makeRes()
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)])
    await POST_PHOTO(
      {
        params: { token: "tok_1" },
        auth_context: { actor_id: "cus_1" },
        body: { product_id: "prod_a", content_type: "image/jpeg", base64: jpeg.toString("base64") },
        scope: s.scope,
      } as any,
      res,
    )
    expect(mockUpload).toHaveBeenCalledTimes(1)
    const arg = (mockUpload.mock.calls[0] as any[])[0]
    expect(arg.key).toMatch(/^reviews\/order_1\/[0-9a-f]{32}\.jpg$/)
    expect(arg.contentType).toBe("image/jpeg")
    expect(arg.cacheControl).toBe("no-store")
    expect(res.json).toHaveBeenCalledWith({ photo_key: arg.key })
  })

  it("POST photo: an R2 failure is a plain 500, internals hidden", async () => {
    const s = makeScope()
    mockUpload.mockRejectedValueOnce(new Error("R2 not configured: set R2_BUCKET"))
    const res = makeRes()
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)])
    await POST_PHOTO(
      {
        params: { token: "tok_1" },
        auth_context: { actor_id: "cus_1" },
        body: { product_id: "prod_a", content_type: "image/jpeg", base64: jpeg.toString("base64") },
        scope: s.scope,
      } as any,
      res,
    )
    expect(res.status).toHaveBeenCalledWith(500)
    expect(res.json).toHaveBeenCalledWith({ message: "Something went wrong. Please try again." })
  })
})
