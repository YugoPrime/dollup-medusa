import {
  WEBSITE_SUNDAY_CODE,
  WEBSITE_SUNDAY_EXCLUDED_PRODUCT_IDS,
  desiredApplicationMethod,
  ensureWebsiteSunday,
  isWebsiteSundayCode,
  sundayWindow,
  targetSunday,
  websiteSundayFrom,
  type CampaignSnapshot,
  type EnsureDeps,
  type PromoSnapshot,
  websiteSundayAlerts,
} from "../website-sunday"

const TOYS = "pcat_toys"
const FROM = "2026-12-20"
const on = { WEBSITE_SUNDAY_FROM: FROM }

describe("targetSunday (Mauritius time, UTC+4)", () => {
  it("a Monday points at the coming Sunday", () => {
    expect(targetSunday(Date.parse("2026-12-14T10:00:00Z"), FROM)).toBe("2026-12-20")
  })
  it("Sunday 23:59:59 MU is still that Sunday", () => {
    expect(targetSunday(Date.parse("2026-12-20T19:59:59Z"), FROM)).toBe("2026-12-20")
  })
  it("Monday 00:00 MU moves to the next Sunday", () => {
    expect(targetSunday(Date.parse("2026-12-20T20:00:00Z"), FROM)).toBe("2026-12-27")
  })
  it("Sunday 01:00 MU (Saturday 21:00 UTC) is that Sunday", () => {
    expect(targetSunday(Date.parse("2026-12-26T21:00:00Z"), FROM)).toBe("2026-12-27")
  })
  it("never before FROM", () => {
    expect(targetSunday(Date.parse("2026-12-06T10:00:00Z"), FROM)).toBe("2026-12-20")
  })
})

describe("sundayWindow", () => {
  it("covers the whole Mauritius day", () => {
    expect(sundayWindow("2026-12-27")).toEqual({
      starts_at: "2026-12-27T00:00:00+04:00",
      ends_at: "2026-12-27T23:59:59+04:00",
    })
  })
})

describe("websiteSundayFrom", () => {
  it("accepts a valid Sunday", () => {
    expect(websiteSundayFrom(on)).toBe(FROM)
  })
  it.each([[undefined], [""], ["2026-12-21"], ["2026-02-31"], ["20-12-2026"]])("off for %p", (v) => {
    expect(websiteSundayFrom({ WEBSITE_SUNDAY_FROM: v })).toBeNull()
  })
})

describe("isWebsiteSundayCode", () => {
  it("matches the live and test codes only", () => {
    expect(isWebsiteSundayCode(WEBSITE_SUNDAY_CODE)).toBe(true)
    expect(isWebsiteSundayCode("WEBSITE-SUNDAY-TEST-1")).toBe(true)
    expect(isWebsiteSundayCode("ADVENT-20")).toBe(false)
    expect(isWebsiteSundayCode(null)).toBe(false)
  })
})

// ---------- ensureWebsiteSunday ----------

const RIGHT_RULES = [{ attribute: "metadata.cart_type", operator: "eq", values: ["instock"] }]
const TOYS_RULE = { attribute: "items.product.categories.id", operator: "ne", values: [TOYS] }
const TRIO_RULE = { attribute: "items.product.id", operator: "ne", values: [...WEBSITE_SUNDAY_EXCLUDED_PRODUCT_IDS] }
const RIGHT_METHOD = {
  type: "percentage",
  target_type: "items",
  allocation: "across",
  value: 10,
  target_rules: [TOYS_RULE, TRIO_RULE],
}

function fakeDeps(state: { campaign: CampaignSnapshot | null; promo: PromoSnapshot | null }) {
  const calls: string[] = []
  const created: { campaign?: unknown; promo?: unknown } = {}
  const deps: EnsureDeps = {
    findCampaign: async () => state.campaign,
    createCampaign: async (input) => {
      calls.push("createCampaign")
      created.campaign = input
      state.campaign = { id: "camp_1", starts_at: input.starts_at, ends_at: input.ends_at }
      return { id: "camp_1" }
    },
    updateCampaign: async (id, window) => {
      calls.push(`updateCampaign:${id}:${window.starts_at}`)
      state.campaign = { id, ...window }
    },
    findPromotion: async () => state.promo,
    createPromotion: async (input) => {
      calls.push("createPromotion")
      created.promo = input
      return { id: "promo_1" }
    },
    updatePromotion: async (id, patch) => {
      calls.push(`updatePromotion:${id}:${JSON.stringify(patch)}`)
    },
    toysCategoryId: async () => TOYS,
  }
  return { deps, calls, created }
}

const MONDAY = Date.parse("2026-12-21T06:00:00Z") // Mon 21 Dec 10:00 MU → target 27 Dec

function goodPromo(over: Partial<PromoSnapshot> = {}): PromoSnapshot {
  return {
    id: "promo_1",
    status: "active",
    campaign_id: "camp_1",
    rules: RIGHT_RULES,
    application_method: RIGHT_METHOD,
    ...over,
  }
}

describe("ensureWebsiteSunday", () => {
  it("first run creates the campaign on the target Sunday and the website-only promotion", async () => {
    const { deps, calls, created } = fakeDeps({ campaign: null, promo: null })
    const res = await ensureWebsiteSunday(deps, on, Date.parse("2026-12-14T10:00:00Z"))
    expect(res).toEqual({ status: "ok", sunday: "2026-12-20", changed: ["campaign created", "promotion created"] })
    expect(calls).toEqual(["createCampaign", "createPromotion"])
    expect(created.campaign).toEqual({
      name: "Website Sunday",
      campaign_identifier: "website-sunday",
      starts_at: "2026-12-20T00:00:00+04:00",
      ends_at: "2026-12-20T23:59:59+04:00",
    })
    expect(created.promo).toEqual({
      code: "WEBSITE-SUNDAY",
      type: "standard",
      is_automatic: true,
      status: "active",
      campaign_id: "camp_1",
      rules: RIGHT_RULES,
      application_method: RIGHT_METHOD,
    })
  })

  it("moves last Sunday's window to the next Sunday and touches nothing else", async () => {
    const { deps, calls } = fakeDeps({
      campaign: { id: "camp_1", starts_at: "2026-12-19T20:00:00.000Z", ends_at: "2026-12-20T19:59:59.000Z" },
      promo: goodPromo(),
    })
    const res = await ensureWebsiteSunday(deps, on, MONDAY)
    expect(res).toEqual({ status: "ok", sunday: "2026-12-27", changed: ["window moved"] })
    expect(calls).toEqual(["updateCampaign:camp_1:2026-12-27T00:00:00+04:00"])
  })

  it("does nothing when the window is already right (same instant, other notation)", async () => {
    const { deps, calls } = fakeDeps({
      campaign: { id: "camp_1", starts_at: "2026-12-26T20:00:00.000Z", ends_at: "2026-12-27T19:59:59.000Z" },
      promo: goodPromo(),
    })
    const res = await ensureWebsiteSunday(deps, on, MONDAY)
    expect(res).toEqual({ status: "ok", sunday: "2026-12-27", changed: [] })
    expect(calls).toEqual([])
  })

  it("re-activates an inactive promotion", async () => {
    const { deps, calls } = fakeDeps({
      campaign: { id: "camp_1", starts_at: "2026-12-26T20:00:00.000Z", ends_at: "2026-12-27T19:59:59.000Z" },
      promo: goodPromo({ status: "inactive" }),
    })
    const res = await ensureWebsiteSunday(deps, on, MONDAY)
    expect(res).toEqual({ status: "ok", sunday: "2026-12-27", changed: ["promotion activated"] })
    expect(calls).toEqual(['updatePromotion:promo_1:{"status":"active"}'])
  })

  it("off: sets the promotion inactive and reports off", async () => {
    const { deps, calls } = fakeDeps({ campaign: null, promo: goodPromo() })
    const res = await ensureWebsiteSunday(deps, { WEBSITE_SUNDAY_FROM: "" }, MONDAY)
    expect(res).toEqual({ status: "off" })
    expect(calls).toEqual(['updatePromotion:promo_1:{"status":"inactive"}'])
  })

  it("off with nothing created: does nothing", async () => {
    const { deps, calls } = fakeDeps({ campaign: null, promo: null })
    expect(await ensureWebsiteSunday(deps, {}, MONDAY)).toEqual({ status: "off" })
    expect(calls).toEqual([])
  })

  it("fails closed when the website-only rule is gone: sets the promotion inactive (DM orders must never get 10%)", async () => {
    const { deps, calls } = fakeDeps({
      campaign: { id: "camp_1", starts_at: "2026-12-26T20:00:00.000Z", ends_at: "2026-12-27T19:59:59.000Z" },
      promo: goodPromo({ rules: [] }),
    })
    const res = await ensureWebsiteSunday(deps, on, MONDAY)
    expect(res).toEqual({
      status: "drift",
      sunday: "2026-12-27",
      problems: ["promotion rules differ from the website-only rule: promotion set inactive"],
    })
    expect(calls).toEqual(['updatePromotion:promo_1:{"status":"inactive"}'])
  })

  it("stays inactive while the website-only rule is still wrong (never re-activated)", async () => {
    const { deps, calls } = fakeDeps({
      campaign: { id: "camp_1", starts_at: "2026-12-26T20:00:00.000Z", ends_at: "2026-12-27T19:59:59.000Z" },
      promo: goodPromo({ rules: [], status: "inactive" }),
    })
    const res = await ensureWebsiteSunday(deps, on, MONDAY)
    expect(res.status).toBe("drift")
    expect(calls).toEqual([])
  })

  it("a changed discount is reported, and an unlinked promotion is still tied to its Sunday window", async () => {
    const { deps, calls } = fakeDeps({
      campaign: { id: "camp_1", starts_at: "2026-12-26T20:00:00.000Z", ends_at: "2026-12-27T19:59:59.000Z" },
      promo: goodPromo({ campaign_id: null, application_method: { ...RIGHT_METHOD, value: 20 } }),
    })
    const res = await ensureWebsiteSunday(deps, on, MONDAY)
    expect(res).toEqual({
      status: "drift",
      sunday: "2026-12-27",
      problems: ["promotion discount differs from 10% off items, toys and the Babe Trio left out"],
    })
    expect(calls).toEqual(['updatePromotion:promo_1:{"campaign_id":"camp_1"}'])
  })

  it("leaves the Babe Trio products out of the 10% (toys rule first, then the trio's five products)", () => {
    expect(WEBSITE_SUNDAY_EXCLUDED_PRODUCT_IDS).toHaveLength(5)
    expect(desiredApplicationMethod(TOYS).target_rules).toEqual([TOYS_RULE, TRIO_RULE])
  })

  it("a live promotion without the trio rule is drift, and is not rewritten", async () => {
    const { deps, calls } = fakeDeps({
      campaign: { id: "camp_1", starts_at: "2026-12-26T20:00:00.000Z", ends_at: "2026-12-27T19:59:59.000Z" },
      promo: goodPromo({ application_method: { ...RIGHT_METHOD, target_rules: [TOYS_RULE] } }),
    })
    const res = await ensureWebsiteSunday(deps, on, MONDAY)
    expect(res).toEqual({
      status: "drift",
      sunday: "2026-12-27",
      problems: ["promotion discount differs from 10% off items, toys and the Babe Trio left out"],
    })
    expect(calls).toEqual([])
  })

  it("reports drift when the discount method changed (e.g. 20% or toys included)", async () => {
    const { deps } = fakeDeps({
      campaign: { id: "camp_1", starts_at: "2026-12-26T20:00:00.000Z", ends_at: "2026-12-27T19:59:59.000Z" },
      promo: goodPromo({ application_method: { ...RIGHT_METHOD, value: 20 } }),
    })
    const res = await ensureWebsiteSunday(deps, on, MONDAY)
    expect(res).toEqual({
      status: "drift",
      sunday: "2026-12-27",
      problems: ["promotion discount differs from 10% off items, toys and the Babe Trio left out"],
    })
  })

  it("links an unlinked promotion to the campaign", async () => {
    const { deps, calls } = fakeDeps({
      campaign: { id: "camp_1", starts_at: "2026-12-26T20:00:00.000Z", ends_at: "2026-12-27T19:59:59.000Z" },
      promo: goodPromo({ campaign_id: null }),
    })
    const res = await ensureWebsiteSunday(deps, on, MONDAY)
    expect(res).toEqual({ status: "ok", sunday: "2026-12-27", changed: ["promotion linked to campaign"] })
    expect(calls).toEqual(['updatePromotion:promo_1:{"campaign_id":"camp_1"}'])
  })
})

describe("websiteSundayAlerts (job → Telegram)", () => {
  const SAT = Date.parse("2026-12-26T08:00:00Z") // Sat 26 Dec 12:00 MU
  const ok27 = { status: "ok" as const, sunday: "2026-12-27", changed: [] }

  it("a non-empty but invalid WEBSITE_SUNDAY_FROM says the offer is OFF", () => {
    expect(websiteSundayAlerts({ WEBSITE_SUNDAY_FROM: "20/12/2026" }, { status: "off" }, MONDAY).map((a) => a.kind)).toEqual([
      "invalid-from",
    ])
    expect(websiteSundayAlerts({ WEBSITE_SUNDAY_FROM: "2026-12-19" }, { status: "off" }, MONDAY).map((a) => a.kind)).toEqual([
      "invalid-from",
    ])
  })
  it("an empty switch is a deliberate off: no alert", () => {
    expect(websiteSundayAlerts({ WEBSITE_SUNDAY_FROM: "" }, { status: "off" }, MONDAY)).toEqual([])
  })
  it("Saturday: quiet when tomorrow is set", () => {
    expect(websiteSundayAlerts(on, ok27, SAT)).toEqual([])
  })
  it("Saturday: alerts when tomorrow's 10% is not set", () => {
    const wrong = { status: "ok" as const, sunday: "2027-01-03", changed: [] }
    expect(websiteSundayAlerts(on, wrong, SAT).map((a) => a.kind)).toEqual(["saturday"])
    // A mistyped switch on a Saturday: one "invalid" alert, not a second Saturday one.
    expect(websiteSundayAlerts({ WEBSITE_SUNDAY_FROM: "2026-13-01" }, { status: "off" }, SAT).map((a) => a.kind)).toEqual([
      "invalid-from",
    ])
  })
  it("Saturday before the first Sunday: quiet", () => {
    const sat12 = Date.parse("2026-12-12T08:00:00Z")
    expect(websiteSundayAlerts(on, { status: "ok", sunday: "2026-12-20", changed: [] }, sat12)).toEqual([])
  })
  it("drift alerts on any day", () => {
    const drift = { status: "drift" as const, sunday: "2026-12-27", problems: ["x"] }
    expect(websiteSundayAlerts(on, drift, MONDAY).map((a) => a.kind)).toEqual(["drift"])
    expect(websiteSundayAlerts(on, drift, SAT).map((a) => a.kind)).toEqual(["drift", "saturday"])
  })
})
