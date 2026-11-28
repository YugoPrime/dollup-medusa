import {
  RATE_LIMIT_MESSAGE,
  REVIEW_RATE_LIMITS,
  clientIp,
  createRateLimiter,
  reviewRateLimit,
} from "../review-rate-limit"
import middlewares from "../../api/middlewares"

const MIN = 60 * 1000

describe("createRateLimiter", () => {
  it("allows up to the limit in a window, then refuses", () => {
    const l = createRateLimiter({ limit: 3, windowMs: 10 * MIN })
    expect([l.hit("a", 0), l.hit("a", 1), l.hit("a", 2), l.hit("a", 3)]).toEqual([true, true, true, false])
    // another key has its own window
    expect(l.hit("b", 4)).toBe(true)
  })

  it("starts a new window once the old one is over", () => {
    const l = createRateLimiter({ limit: 1, windowMs: 10 * MIN })
    expect(l.hit("a", 0)).toBe(true)
    expect(l.hit("a", 10 * MIN - 1)).toBe(false)
    expect(l.hit("a", 10 * MIN)).toBe(true)
  })

  it("prunes finished windows so the map can't grow without bound", () => {
    const l = createRateLimiter({ limit: 5, windowMs: 10 * MIN })
    for (let i = 0; i < 100; i++) l.hit(`ip${i}`, 0)
    expect(l.size()).toBe(100)
    l.hit("late", 10 * MIN)
    expect(l.size()).toBe(1)
  })

  it("caps the number of keys", () => {
    const l = createRateLimiter({ limit: 5, windowMs: 10 * MIN, maxKeys: 10 })
    for (let i = 0; i < 50; i++) l.hit(`ip${i}`, i)
    expect(l.size()).toBeLessThanOrEqual(10)
    // the newest key is still tracked
    expect(l.size()).toBeGreaterThan(0)
  })
})

describe("clientIp", () => {
  it("prefers cf-connecting-ip", () => {
    expect(
      clientIp({ headers: { "cf-connecting-ip": " 1.1.1.1 ", "x-forwarded-for": "2.2.2.2" }, ip: "3.3.3.3" }),
    ).toBe("1.1.1.1")
  })
  it("then the first x-forwarded-for hop", () => {
    expect(clientIp({ headers: { "x-forwarded-for": "2.2.2.2, 10.0.0.1" }, ip: "3.3.3.3" })).toBe("2.2.2.2")
    expect(clientIp({ headers: { "x-forwarded-for": ["4.4.4.4, 10.0.0.1"] } })).toBe("4.4.4.4")
  })
  it("then req.ip", () => {
    expect(clientIp({ headers: {}, ip: "3.3.3.3" })).toBe("3.3.3.3")
    expect(clientIp({ headers: { "x-forwarded-for": " " } })).toBe("unknown")
  })
})

describe("reviewRateLimit", () => {
  const res = () => {
    const r: any = {}
    r.status = jest.fn(() => r)
    r.json = jest.fn(() => r)
    return r
  }

  it("responds 429 past the limit and never calls next", () => {
    const mw = reviewRateLimit(2)
    const req = { headers: { "cf-connecting-ip": "9.9.9.9" } } as any
    const next = jest.fn()
    mw(req, res(), next)
    mw(req, res(), next)
    const r = res()
    mw(req, r, next)
    expect(next).toHaveBeenCalledTimes(2)
    expect(r.status).toHaveBeenCalledWith(429)
    expect(r.json).toHaveBeenCalledWith({ message: RATE_LIMIT_MESSAGE })
    // a different IP is unaffected
    const other = jest.fn()
    mw({ headers: { "cf-connecting-ip": "8.8.8.8" } } as any, res(), other)
    expect(other).toHaveBeenCalled()
  })

  it("has the ruled limits: photo and submit only, the GET is not limited", () => {
    expect(REVIEW_RATE_LIMITS).toEqual({ photo: 20, submit: 10 })
    expect(RATE_LIMIT_MESSAGE).toBe("Too many requests, please try again in a few minutes.")
  })
})

describe("review middleware entries", () => {
  it("limit the photo and submit POSTs only; the GET has no entry", () => {
    const routes = ((middlewares as any).routes ?? []) as any[]
    const review = routes.filter((r) => String(r.matcher).startsWith("/store/reviews"))
    expect(review.map((r) => [r.matcher, r.methods])).toEqual([
      ["/store/reviews/:token", ["POST"]],
      ["/store/reviews/:token/photo", ["POST"]],
    ])
    expect(review.every((r) => Array.isArray(r.middlewares) && r.middlewares.length === 1)).toBe(true)
    expect(review[1].bodyParser).toEqual({ sizeLimit: "3mb" })
  })
})
