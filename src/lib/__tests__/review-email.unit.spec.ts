import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

jest.mock("../review-load", () => ({
  ...jest.requireActual("../review-load"),
  loadQueueRows: jest.fn(),
  queueDepsFromScope: jest.fn(() => ({})),
}))

import { loadQueueRows } from "../review-load"
import { balanceSentence } from "../review-email-copy"
import {
  buildEmailItems,
  pointsLine,
  runReviewRequestEmails,
  selectEmailDue,
  sendPhotoApprovedEmail,
} from "../review-email"
import { addDaysToMauritiusDate, mauritiusToday } from "../mauritius-date"
import type { QueueOrder, QueueRow } from "../review-staff"

const mockLoad = loadQueueRows as jest.Mock

const dress = { id: "prod_a", metadata: null, categories: [{ handle: "dresses", parent_category: { handle: "clothing" } }] }
const dress2 = { id: "prod_b", metadata: null, categories: [{ handle: "dresses", parent_category: { handle: "clothing" } }] }
const teddy = { id: "prod_ad", metadata: {}, categories: [{ handle: "teddies", parent_category: { handle: "intimates" } }] }
const lingerie = { id: "prod_l", metadata: null, categories: [{ handle: "bras", parent_category: { handle: "lingerie" } }] }

function row(over: Partial<QueueRow> = {}): QueueRow {
  return {
    order_id: "order_1",
    display_id: 1203,
    name: "Anais Lebon",
    phone: null,
    email: "anais@gmail.com",
    website: true,
    kind: "photo",
    items: [],
    due_date: mauritiusToday(),
    request: null,
    can_remind: false,
    just_delivered: false,
    delivered_on: mauritiusToday(),
    by_post: false,
    ...over,
  }
}

function order(items: QueueOrder["items"], over: Partial<QueueOrder> = {}): QueueOrder {
  return {
    id: "order_1",
    display_id: 1203,
    status: "pending",
    first_name: "Anais",
    last_name: "Lebon",
    items,
    created_at: "2026-11-20T08:00:00.000Z",
    metadata: { cart_type: "web" },
    email: "anais@gmail.com",
    phone: null,
    ...over,
  }
}

const line = (title: string, product: any, thumb: string | null = `https://cdn/${title}.jpg`) => ({
  title,
  thumbnail: thumb,
  product_id: product ? product.id : null,
  product,
})

describe("selectEmailDue", () => {
  it("keeps website rows with a sendable email and no asked_at", () => {
    const keep = row()
    const dm = row({ order_id: "o2", website: false })
    const local = row({ order_id: "o3", email: "dm-5712@dollupboutique.local" })
    const noEmail = row({ order_id: "o4", email: null })
    const asked = row({
      order_id: "o5",
      request: { id: "r", link: "x", asked_at: "2026-11-28T06:00:00.000Z", asked_via: "email" },
    })
    const fresh = row({
      order_id: "o6",
      request: { id: "r6", link: "x", asked_at: null, asked_via: null },
    })
    expect(selectEmailDue([keep, dm, local, noEmail, asked, fresh], mauritiusToday()).map((r) => r.order_id)).toEqual(["order_1", "o6"])
  })
})

describe("selectEmailDue window", () => {
  const today = "2026-11-30"
  const ids = (days: number) =>
    selectEmailDue([row({ due_date: addDaysToMauritiusDate(today, days) })], today).length
  it("due today and 3 days ago are sent", () => {
    expect(ids(0)).toBe(1)
    expect(ids(-3)).toBe(1)
  })
  it("due 4 days ago or more is not sent", () => {
    expect(ids(-4)).toBe(0)
    expect(ids(-20)).toBe(0)
  })
  it("never emails an order that isn't due yet, even if one reaches the list", () => {
    expect(ids(1)).toBe(0)
    expect(selectEmailDue([row({ due_date: today, just_delivered: true })], today)).toEqual([])
  })
})

describe("buildEmailItems (privacy)", () => {
  it("a private order gets no items at all", () => {
    expect(buildEmailItems(order([line("Silk Teddy", teddy)]), "private")).toEqual([])
    // even a harmless line inside a private-kind order
    expect(buildEmailItems(order([line("Satin Dress", dress)]), "private")).toEqual([])
  })

  it("drops custom lines, admin auto lines, private products and lines whose product is gone", () => {
    const items = buildEmailItems(
      order([
        line("Satin Dress", dress),
        line("Hem alteration", null),
        line("Discount", null),
        line("Adjustment", null),
        line("Delivery — Home Delivery", null),
        line("Silk Teddy", teddy),
        { title: "Old thing", thumbnail: null, product_id: "prod_gone", product: null },
      ]),
      "photo",
    )
    expect(items).toEqual([{ title: "Satin Dress", thumbnail: "https://cdn/Satin Dress.jpg" }])
  })

  it("several sizes of one product are one item; other products stay", () => {
    const items = buildEmailItems(
      order([line("Satin Dress", dress), line("Satin Dress", dress), line("Linen Dress", dress2, null)]),
      "photo",
    )
    expect(items).toEqual([
      { title: "Satin Dress", thumbnail: "https://cdn/Satin Dress.jpg" },
      { title: "Linen Dress", thumbnail: null },
    ])
  })

  it("a photo order lists only the pieces she can photograph (never the lingerie)", () => {
    const items = buildEmailItems(order([line("Satin Dress", dress), line("Lace Bra", lingerie)]), "photo")
    expect(items).toEqual([{ title: "Satin Dress", thumbnail: "https://cdn/Satin Dress.jpg" }])
  })

  it("a words order keeps its (non-private) product lines", () => {
    expect(buildEmailItems(order([line("Lace Bra", lingerie)]), "words")).toHaveLength(1)
  })
})

describe("pointsLine", () => {
  it("photo orders mention both photo and words points", () => {
    expect(pointsLine("photo")).toMatch(/25 points for your words/)
    expect(pointsLine("photo")).toMatch(/25 for each photo/)
  })
  it("words and private orders: 50 points, no photo", () => {
    for (const k of ["words", "private"] as const) {
      expect(pointsLine(k)).toMatch(/50 points/)
      expect(pointsLine(k)).not.toMatch(/photo/i)
    }
  })
})

function makeContainer(opts: { enabled: boolean; createImpl?: jest.Mock } = { enabled: true }) {
  const createNotifications = opts.createImpl ?? jest.fn(async () => ({ id: "n", external_id: "re_1" }))
  const markAsked = jest.fn(async () => undefined)
  const getOrCreateRequest = jest.fn(async (orderId: string) => ({
    id: `rreq_${orderId}`,
    token: `tok_${orderId}`,
    asked_at: null,
  }))
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
  const storeConfig = { getEmailSettings: jest.fn(async () => ({ enabled_order_delivered: opts.enabled })) }
  const reviews = { getOrCreateRequest, markAsked }
  const map: Record<string, unknown> = {
    [ContainerRegistrationKeys.LOGGER]: logger,
    store_config: storeConfig,
    review: reviews,
    [Modules.NOTIFICATION]: { createNotifications },
  }
  return {
    container: { resolve: (k: string) => map[k] } as any,
    createNotifications,
    markAsked,
    getOrCreateRequest,
    logger,
  }
}

describe("runReviewRequestEmails", () => {
  beforeEach(() => {
    mockLoad.mockReset()
  })

  it("switch off: sends nothing and does not even load", async () => {
    const f = makeContainer({ enabled: false })
    const res = await runReviewRequestEmails(f.container)
    expect(res).toEqual({ sent: 0, skipped: "switch_off" })
    expect(f.createNotifications).not.toHaveBeenCalled()
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it("switch on: one due website order is emailed, then marked asked", async () => {
    const f = makeContainer()
    mockLoad.mockResolvedValue({
      rows: [row()],
      orders: new Map([["order_1", order([line("Satin Dress", dress), line("Discount", null)])]]),
    })
    const res = await runReviewRequestEmails(f.container)
    expect(res).toEqual({ sent: 1, skipped: null })
    expect(f.getOrCreateRequest).toHaveBeenCalledWith("order_1", "photo")
    expect(f.createNotifications).toHaveBeenCalledTimes(1)
    expect(f.createNotifications).toHaveBeenCalledWith({
      to: "anais@gmail.com",
      channel: "email",
      template: "review-request",
      data: {
        firstName: "Anais",
        displayId: 1203,
        kind: "photo",
        link: "https://dollupboutique.com/review/tok_order_1",
        items: [{ title: "Satin Dress", thumbnail: "https://cdn/Satin Dress.jpg" }],
      },
    })
    expect(f.markAsked).toHaveBeenCalledWith("rreq_order_1", "email")
    // send happens before markAsked
    expect(f.createNotifications.mock.invocationCallOrder[0]).toBeLessThan(f.markAsked.mock.invocationCallOrder[0])
  })

  it("Resend swallowed the failure (no external_id): not marked, tried again tomorrow", async () => {
    const f = makeContainer({ enabled: true, createImpl: jest.fn(async () => ({ id: "notif_1" })) })
    mockLoad.mockResolvedValue({
      rows: [row()],
      orders: new Map([["order_1", order([line("Satin Dress", dress)])]]),
    })
    const res = await runReviewRequestEmails(f.container)
    expect(res.sent).toBe(0)
    expect(f.markAsked).not.toHaveBeenCalled()
    expect(f.logger.warn).toHaveBeenCalledWith("[review-email] not sent for order order_1")
  })

  it("an external_id (single or array result) marks the order asked", async () => {
    for (const result of [{ id: "n", external_id: "re_1" }, [{ id: "n", external_id: "re_1" }]]) {
      const f = makeContainer({ enabled: true, createImpl: jest.fn(async () => result) })
      mockLoad.mockResolvedValue({
        rows: [row()],
        orders: new Map([["order_1", order([line("Satin Dress", dress)])]]),
      })
      expect((await runReviewRequestEmails(f.container)).sent).toBe(1)
      expect(f.markAsked).toHaveBeenCalledWith("rreq_order_1", "email")
    }
  })

  it("a private order is emailed with items: []", async () => {
    const f = makeContainer()
    mockLoad.mockResolvedValue({
      rows: [row({ kind: "private" })],
      orders: new Map([["order_1", order([line("Silk Teddy", teddy)])]]),
    })
    await runReviewRequestEmails(f.container)
    const call = f.createNotifications.mock.calls[0][0] as any
    expect(call.data.kind).toBe("private")
    expect(call.data.items).toEqual([])
    expect(JSON.stringify(call)).not.toMatch(/Teddy/)
  })

  it("a send that throws is logged, not marked, and the other rows still go", async () => {
    const create = jest.fn()
    create.mockRejectedValueOnce(new Error("resend down"))
    create.mockResolvedValue({ id: "n", external_id: "re_1" })
    const f = makeContainer({ enabled: true, createImpl: create })
    mockLoad.mockResolvedValue({
      rows: [row(), row({ order_id: "order_2", display_id: 1204, email: "b@gmail.com" })],
      orders: new Map([
        ["order_1", order([line("Satin Dress", dress)])],
        ["order_2", order([line("Linen Dress", dress2)], { id: "order_2", display_id: 1204 })],
      ]),
    })
    const res = await runReviewRequestEmails(f.container)
    expect(res.sent).toBe(1)
    expect(f.markAsked).toHaveBeenCalledTimes(1)
    expect(f.markAsked).toHaveBeenCalledWith("rreq_order_2", "email")
    expect(f.logger.error).toHaveBeenCalledWith(expect.stringContaining("resend down"))
    expect(f.logger.info).toHaveBeenCalledWith("[review-email] sent 1, failed 1")
  })

  it("an old due order (5 days) is not emailed", async () => {
    const f = makeContainer()
    mockLoad.mockResolvedValue({
      rows: [row({ due_date: addDaysToMauritiusDate(mauritiusToday(), -5) })],
      orders: new Map([["order_1", order([line("Satin Dress", dress)])]]),
    })
    expect((await runReviewRequestEmails(f.container)).sent).toBe(0)
    expect(f.createNotifications).not.toHaveBeenCalled()
  })

  it("skips rows already asked or with no sendable email", async () => {
    const f = makeContainer()
    mockLoad.mockResolvedValue({
      rows: [
        row({ request: { id: "r", link: "x", asked_at: "2026-11-28T06:00:00.000Z", asked_via: "email" } }),
        row({ order_id: "o3", email: "dm-1@dollupboutique.local" }),
        row({ order_id: "o4", website: false }),
      ],
      orders: new Map(),
    })
    const res = await runReviewRequestEmails(f.container)
    expect(res.sent).toBe(0)
    expect(f.createNotifications).not.toHaveBeenCalled()
  })
})

describe("balanceSentence", () => {
  const base = { minRedeem: 150, minRedeemMur: 150 }
  it("below the minimum: how far she is, no money-off claim", () => {
    const t = balanceSentence({ ...base, balance: 50, balanceMur: 50 })
    expect(t).toBe("Your balance is now 50 points. 100 more points to unlock Rs 150 off.")
    expect(t).not.toMatch(/worth/)
  })
  it("exactly at the minimum: money off", () => {
    expect(balanceSentence({ ...base, balance: 150, balanceMur: 150 })).toBe(
      "Your balance is now 150 points, worth Rs 150 off your next order.",
    )
  })
  it("above the minimum: money off, thousands separated", () => {
    expect(balanceSentence({ ...base, balance: 1830, balanceMur: 1830 })).toBe(
      "Your balance is now 1,830 points, worth Rs 1,830 off your next order.",
    )
  })
})

describe("sendPhotoApprovedEmail", () => {
  function photoContainer(customer: any, settings: any = { redeem_rate_mur_per_100_pts: 100, min_redeem_points: 150 }, enabled = true) {
    const createNotifications = jest.fn(async () => ({}))
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
    const map: Record<string, unknown> = {
      [ContainerRegistrationKeys.LOGGER]: logger,
      [ContainerRegistrationKeys.QUERY]: { graph: jest.fn(async () => ({ data: customer ? [customer] : [] })) },
      store_config: { getEmailSettings: jest.fn(async () => ({ enabled_order_delivered: enabled })) },
      loyalty: { getSettings: jest.fn(async () => settings) },
      [Modules.NOTIFICATION]: { createNotifications },
    }
    return { container: { resolve: (k: string) => map[k] } as any, createNotifications, logger }
  }

  it("sends points, balance and its rupee value", async () => {
    const f = photoContainer({ id: "cus_1", email: "a@gmail.com", first_name: "Anais" })
    await sendPhotoApprovedEmail(f.container, { customerId: "cus_1", pointsAdded: 50, balance: 175 })
    expect(f.createNotifications).toHaveBeenCalledWith({
      to: "a@gmail.com",
      channel: "email",
      template: "review-photo-approved",
      data: {
        firstName: "Anais",
        pointsAdded: 50,
        balance: 175,
        balanceMur: 175,
        minRedeem: 150,
        minRedeemMur: 150,
        shopUrl: "https://dollupboutique.com/shop",
      },
    })
  })

  it("uses the live redeem rate", async () => {
    const f = photoContainer(
      { id: "cus_1", email: "a@gmail.com", first_name: null },
      { redeem_rate_mur_per_100_pts: 50, min_redeem_points: 200 },
    )
    await sendPhotoApprovedEmail(f.container, { customerId: "cus_1", pointsAdded: 25, balance: 200 })
    expect((f.createNotifications.mock.calls[0] as any)[0].data.balanceMur).toBe(100)
  })

  it("switch off: still sent (not behind the request switch)", async () => {
    const f = photoContainer({ id: "cus_1", email: "a@gmail.com", first_name: "A" }, undefined, false)
    await sendPhotoApprovedEmail(f.container, { customerId: "cus_1", pointsAdded: 25, balance: 25 })
    expect(f.createNotifications).toHaveBeenCalledTimes(1)
  })

  it("skips silently with no sendable email or no customer", async () => {
    const a = photoContainer({ id: "cus_1", email: "dm-1@dollupboutique.local", first_name: "X" })
    await sendPhotoApprovedEmail(a.container, { customerId: "cus_1", pointsAdded: 25, balance: 25 })
    expect(a.createNotifications).not.toHaveBeenCalled()
    const b = photoContainer(null)
    await sendPhotoApprovedEmail(b.container, { customerId: "cus_x", pointsAdded: 25, balance: 25 })
    expect(b.createNotifications).not.toHaveBeenCalled()
  })
})
