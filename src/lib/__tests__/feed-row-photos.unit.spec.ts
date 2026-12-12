jest.mock("../grid-planner", () => ({ loadGridProduct: jest.fn() }))

import { POST } from "../../api/admin/feed-posts/[id]/photos/route"
import { FEED_POSTS_MODULE } from "../../modules/feed-posts"
import { setFeedRowPhotos } from "../feed-row-photos"
import { loadGridProduct } from "../grid-planner"
import { BACK, FRONT, GONE, IS2571_PRODUCT, PLANNED_ROW } from "./fixtures/is2571"

/**
 * The Feed Planner's "take a photo out of this post": the owner picks which of
 * a day's photos post. Only photos still on the live product are accepted (the
 * 18:00 publish drops any other), at least one must stay, and a posted,
 * skipped or past day can't change.
 */

const TODAY = "2026-11-26"

function fakeScope(rows: Array<Record<string, unknown>>) {
  const feed = {
    listFeedPosts: jest.fn(async (f: { id: string }) => rows.filter((r) => r.id === f.id)),
    setImageUrls: jest.fn(async () => undefined),
  }
  const scope = {
    resolve: (key: string) => {
      if (key === FEED_POSTS_MODULE) return feed
      throw new Error(`unexpected resolve ${key}`)
    },
  }
  return { scope: scope as never, feed }
}

beforeEach(() => {
  jest.mocked(loadGridProduct).mockReset()
  jest.mocked(loadGridProduct).mockResolvedValue({ product: IS2571_PRODUCT, published: true, socialExcluded: false })
})

describe("setFeedRowPhotos", () => {
  it("saves the chosen photos, in the order given", async () => {
    const { scope, feed } = fakeScope([PLANNED_ROW])

    const result = await setFeedRowPhotos({ scope, feedPostId: "fp_1", imageUrls: [BACK], today: TODAY })

    expect(result).toEqual({ ok: true, row: { ...PLANNED_ROW, image_urls: [BACK] } })
    expect(feed.setImageUrls).toHaveBeenCalledWith("fp_1", [BACK])
    expect(loadGridProduct).toHaveBeenCalledWith(scope, "prod_is2571")
  })

  it("can put back a photo of the product that the row no longer has", async () => {
    const { scope, feed } = fakeScope([{ ...PLANNED_ROW, image_urls: [FRONT] }])

    const result = await setFeedRowPhotos({ scope, feedPostId: "fp_1", imageUrls: [FRONT, BACK], today: TODAY })

    expect(result.ok).toBe(true)
    expect(feed.setImageUrls).toHaveBeenCalledWith("fp_1", [FRONT, BACK])
  })

  it("lets a failed day (retried at 18:00) change too", async () => {
    const { scope, feed } = fakeScope([{ ...PLANNED_ROW, status: "failed" }])

    const result = await setFeedRowPhotos({ scope, feedPostId: "fp_1", imageUrls: [FRONT], today: TODAY })

    expect(result.ok).toBe(true)
    expect(feed.setImageUrls).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["no list", undefined],
    ["an empty list", []],
    ["a non-string", [FRONT, 42]],
    ["a blank url", [" "]],
    ["the same photo twice", [FRONT, FRONT]],
    ["more than Instagram's 10", Array.from({ length: 11 }, (_, i) => `${FRONT}?v=${i}`)],
  ])("refuses %s: bad_input", async (_label, imageUrls) => {
    const { scope, feed } = fakeScope([PLANNED_ROW])

    const result = await setFeedRowPhotos({ scope, feedPostId: "fp_1", imageUrls, today: TODAY })

    expect(result).toEqual({ ok: false, reason: "bad_input" })
    expect(feed.setImageUrls).not.toHaveBeenCalled()
  })

  it("refuses an unknown row: not_found", async () => {
    const { scope } = fakeScope([PLANNED_ROW])

    expect(await setFeedRowPhotos({ scope, feedPostId: "fp_x", imageUrls: [FRONT], today: TODAY })).toEqual({
      ok: false,
      reason: "not_found",
    })
  })

  it("refuses a day that already posted: posted", async () => {
    const { scope, feed } = fakeScope([{ ...PLANNED_ROW, status: "posted" }])

    expect(await setFeedRowPhotos({ scope, feedPostId: "fp_1", imageUrls: [FRONT], today: TODAY })).toEqual({
      ok: false,
      reason: "posted",
    })
    expect(feed.setImageUrls).not.toHaveBeenCalled()
  })

  it.each([
    ["a skipped day", { status: "skipped" }],
    ["a past day", { post_date: "2026-11-25" }],
    ["a day with no product", { product_id: null }],
  ])("refuses %s: not_editable", async (_label, patch) => {
    const { scope, feed } = fakeScope([{ ...PLANNED_ROW, ...patch }])

    expect(await setFeedRowPhotos({ scope, feedPostId: "fp_1", imageUrls: [FRONT], today: TODAY })).toEqual({
      ok: false,
      reason: "not_editable",
    })
    expect(feed.setImageUrls).not.toHaveBeenCalled()
  })

  it("refuses when the product is gone: no_product", async () => {
    jest.mocked(loadGridProduct).mockResolvedValue({ product: null, published: false, socialExcluded: false })
    const { scope, feed } = fakeScope([PLANNED_ROW])

    expect(await setFeedRowPhotos({ scope, feedPostId: "fp_1", imageUrls: [FRONT], today: TODAY })).toEqual({
      ok: false,
      reason: "no_product",
    })
    expect(feed.setImageUrls).not.toHaveBeenCalled()
  })

  it("refuses a photo that isn't on the live product: not_on_product", async () => {
    const { scope, feed } = fakeScope([PLANNED_ROW])

    expect(await setFeedRowPhotos({ scope, feedPostId: "fp_1", imageUrls: [FRONT, GONE], today: TODAY })).toEqual({
      ok: false,
      reason: "not_on_product",
    })
    expect(feed.setImageUrls).not.toHaveBeenCalled()
  })
})

function fakeRes() {
  const res = { status: jest.fn(), json: jest.fn() }
  res.status.mockReturnValue(res)
  return res
}

describe("POST /admin/feed-posts/:id/photos", () => {
  beforeAll(() => {
    jest.useFakeTimers({ now: new Date("2026-11-26T08:00:00Z"), doNotFake: ["nextTick", "setImmediate"] })
  })
  afterAll(() => jest.useRealTimers())

  it("answers { ok, feed_post } on success", async () => {
    const { scope } = fakeScope([PLANNED_ROW])
    const res = fakeRes()

    await POST({ params: { id: "fp_1" }, body: { image_urls: [BACK] }, scope } as never, res as never)

    expect(res.status).not.toHaveBeenCalled()
    expect(res.json).toHaveBeenCalledWith({ ok: true, feed_post: { ...PLANNED_ROW, image_urls: [BACK] } })
  })

  it.each([
    ["bad_input", 400, { image_urls: [] }, [PLANNED_ROW]],
    ["not_found", 404, { image_urls: [FRONT] }, []],
    ["posted", 409, { image_urls: [FRONT] }, [{ ...PLANNED_ROW, status: "posted" }]],
    ["not_on_product", 422, { image_urls: [GONE] }, [PLANNED_ROW]],
  ])("answers %s with %i and the reason as message", async (reason, status, body, rows) => {
    const { scope } = fakeScope(rows as Array<Record<string, unknown>>)
    const res = fakeRes()

    await POST({ params: { id: "fp_1" }, body, scope } as never, res as never)

    expect(res.status).toHaveBeenCalledWith(status)
    expect(res.json).toHaveBeenCalledWith({ ok: false, reason, message: reason })
  })
})
