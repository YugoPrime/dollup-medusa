/**
 * Website Sunday: 10% off website orders every Mauritius Sunday (spec
 * docs/superpowers/specs/2026-12-14-website-sunday-design.md).
 *
 * One campaign (`website-sunday`) + one automatic promotion (`WEBSITE-SUNDAY`).
 * The hourly `website-sunday-window` job calls `ensureWebsiteSunday`, which
 * keeps the campaign window on the current Sunday (or the next one), so a
 * missed run can only leave a past Sunday behind: never a weekday.
 *
 * Env switch (also drives the Sunday story, see sunday-story.ts):
 *   WEBSITE_SUNDAY_FROM — YYYY-MM-DD, a Sunday: the first Sunday of the offer.
 *                         Empty/missing/invalid/not a Sunday = off (the
 *                         promotion is set inactive).
 */

export const WEBSITE_SUNDAY_CODE = "WEBSITE-SUNDAY"
export const WEBSITE_SUNDAY_TEST_PREFIX = "WEBSITE-SUNDAY-TEST"
export const WEBSITE_SUNDAY_CAMPAIGN = "website-sunday"
export const WEBSITE_SUNDAY_CAMPAIGN_NAME = "Website Sunday"
export const WEBSITE_SUNDAY_PERCENT = 10

const MU_OFFSET_MS = 4 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

type Env = Record<string, string | undefined>

export function isWebsiteSundayCode(code: string | null | undefined): boolean {
  if (!code) return false
  return code === WEBSITE_SUNDAY_CODE || code.startsWith(WEBSITE_SUNDAY_TEST_PREFIX)
}

/** YYYY-MM-DD → UTC midnight ms of that calendar date, or null if invalid. */
function isoDateToUtcMs(raw: string | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((raw ?? "").trim())
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const ms = Date.UTC(year, month - 1, day)
  const back = new Date(ms)
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) {
    return null
  }
  return ms
}

function utcMsToIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** The first Sunday of the offer, or null when the offer is off. */
export function websiteSundayFrom(env: Env): string | null {
  const raw = env.WEBSITE_SUNDAY_FROM?.trim() ?? ""
  const ms = isoDateToUtcMs(raw)
  if (ms == null) return null
  if (new Date(ms).getUTCDay() !== 0) return null
  return raw
}

/**
 * Mauritius date (YYYY-MM-DD) of the Sunday the window should cover: today
 * if today is a Sunday in Mauritius, else the next Sunday; never before FROM.
 */
export function targetSunday(nowMs: number, from: string): string {
  // Shift to Mauritius wall-clock, then take the calendar day.
  const muDayMs = Math.floor((nowMs + MU_OFFSET_MS) / DAY_MS) * DAY_MS
  const weekday = new Date(muDayMs).getUTCDay()
  const sundayMs = muDayMs + ((7 - weekday) % 7) * DAY_MS
  const fromMs = isoDateToUtcMs(from)
  return utcMsToIsoDate(fromMs != null && fromMs > sundayMs ? fromMs : sundayMs)
}

export function sundayWindow(sunday: string): { starts_at: string; ends_at: string } {
  return {
    starts_at: `${sunday}T00:00:00+04:00`,
    ends_at: `${sunday}T23:59:59+04:00`,
  }
}

// ---------- ensureWebsiteSunday ----------

export type RuleSnapshot = { attribute: string; operator: string; values: string[] }

export type PromoSnapshot = {
  id: string
  status: string
  campaign_id: string | null
  rules: RuleSnapshot[]
  application_method: {
    type: string
    target_type: string
    allocation: string | null
    value: number
    target_rules: RuleSnapshot[]
  } | null
}

export type CampaignSnapshot = {
  id: string
  starts_at: string | Date | null
  ends_at: string | Date | null
}

export type DesiredPromotion = {
  code: string
  type: "standard"
  is_automatic: true
  status: "active"
  campaign_id: string
  rules: RuleSnapshot[]
  application_method: {
    type: "percentage"
    target_type: "items"
    allocation: "across"
    value: number
    target_rules: RuleSnapshot[]
  }
}

export type EnsureDeps = {
  findCampaign(): Promise<CampaignSnapshot | null>
  createCampaign(input: {
    name: string
    campaign_identifier: string
    starts_at: string
    ends_at: string
  }): Promise<{ id: string }>
  updateCampaign(id: string, window: { starts_at: string; ends_at: string }): Promise<void>
  findPromotion(): Promise<PromoSnapshot | null>
  createPromotion(input: DesiredPromotion): Promise<{ id: string }>
  updatePromotion(id: string, patch: { status?: "active" | "inactive"; campaign_id?: string }): Promise<void>
  toysCategoryId(): Promise<string>
}

export type EnsureResult =
  | { status: "off" }
  | { status: "ok"; sunday: string; changed: string[] }
  | { status: "drift"; sunday: string; problems: string[] }

/** Website carts only: the storefront stamps metadata.cart_type = "instock". */
export const WEBSITE_RULE: RuleSnapshot = { attribute: "metadata.cart_type", operator: "eq", values: ["instock"] }

export function desiredRules(): RuleSnapshot[] {
  return [WEBSITE_RULE]
}

/**
 * The Babe Trio (Rabbit Bra + adhesive bra + Boob Tape for Rs 1,000, storefront
 * spec 2026-12-31-babe-trio-design.md) must never take the Sunday 10% on top
 * (Rahvi, 31 Dec 2026), so its products are left out of the 10% altogether,
 * also when bought alone: one promotion can't tell "in a trio" from "alone".
 * The trio's own promotions (BABE-TRIO-*) are created by the storefront's
 * scripts/babe-trio-promotion.ts, which lists the same five ids.
 */
export const WEBSITE_SUNDAY_EXCLUDED_PRODUCT_IDS: readonly string[] = [
  "prod_01KQPNEG4HP2VQ6AGSTZ10ZBKM", // IS520 Rabbit Bra
  "prod_01M87DYN36ZYYK9A0TZQFSARNM", // IS2499 Adhesive Breast Lift Pads (same shape)
  "prod_01M87DYN9B475NAZ5SBB35NPT9", // IS2500 Lace-Up Adhesive Bra
  "prod_01KQPNEH5137C34ZT819XTW7WD", // IS522 Push Up Butterfly Bra (old code)
  "prod_01KQPN0YQFEWSA0WXYAQX0N4YF", // IS1361 Boob Tape
]

export function desiredApplicationMethod(toysCategoryId: string): DesiredPromotion["application_method"] {
  return {
    type: "percentage",
    target_type: "items",
    allocation: "across",
    value: WEBSITE_SUNDAY_PERCENT,
    // Every target rule must pass. "ne" on a list passes only when none of the item's values is in it.
    target_rules: [
      { attribute: "items.product.categories.id", operator: "ne", values: [toysCategoryId] },
      { attribute: "items.product.id", operator: "ne", values: [...WEBSITE_SUNDAY_EXCLUDED_PRODUCT_IDS] },
    ],
  }
}

function sameRules(a: RuleSnapshot[], b: RuleSnapshot[]): boolean {
  const key = (rules: RuleSnapshot[]) =>
    rules
      .map((r) => `${r.attribute}|${r.operator}|${[...r.values].sort().join(",")}`)
      .sort()
      .join(";")
  return key(a) === key(b)
}

function sameInstant(a: string | Date | null, b: string): boolean {
  if (a == null) return false
  const ms = a instanceof Date ? a.getTime() : Date.parse(a)
  return ms === Date.parse(b)
}

export async function ensureWebsiteSunday(deps: EnsureDeps, env: Env, nowMs: number): Promise<EnsureResult> {
  const from = websiteSundayFrom(env)
  if (from == null) {
    const promo = await deps.findPromotion()
    if (promo && promo.status !== "inactive") {
      await deps.updatePromotion(promo.id, { status: "inactive" })
    }
    return { status: "off" }
  }

  const sunday = targetSunday(nowMs, from)
  const window = sundayWindow(sunday)
  const changed: string[] = []

  let campaign = await deps.findCampaign()
  if (!campaign) {
    const { id } = await deps.createCampaign({
      name: WEBSITE_SUNDAY_CAMPAIGN_NAME,
      campaign_identifier: WEBSITE_SUNDAY_CAMPAIGN,
      ...window,
    })
    campaign = { id, ...window }
    changed.push("campaign created")
  } else if (!sameInstant(campaign.starts_at, window.starts_at) || !sameInstant(campaign.ends_at, window.ends_at)) {
    await deps.updateCampaign(campaign.id, window)
    changed.push("window moved")
  }

  const toys = await deps.toysCategoryId()
  const promo = await deps.findPromotion()
  if (!promo) {
    await deps.createPromotion({
      code: WEBSITE_SUNDAY_CODE,
      type: "standard",
      is_automatic: true,
      status: "active",
      campaign_id: campaign.id,
      rules: desiredRules(),
      application_method: desiredApplicationMethod(toys),
    })
    changed.push("promotion created")
    return { status: "ok", sunday, changed }
  }

  // Rules and discount are never rewritten by the job: a difference means
  // someone changed them in the admin. A lost website-only rule fails CLOSED
  // (DM, pre-order and mystery-box carts must never get the 10%): the
  // promotion goes inactive and stays so until the rule is fixed. A changed
  // discount is only reported.
  if (!sameRules(promo.rules, desiredRules())) {
    if (promo.status !== "inactive") await deps.updatePromotion(promo.id, { status: "inactive" })
    return { status: "drift", sunday, problems: ["promotion rules differ from the website-only rule: promotion set inactive"] }
  }
  const problems: string[] = []
  const want = desiredApplicationMethod(toys)
  const am = promo.application_method
  if (
    !am ||
    am.type !== want.type ||
    am.target_type !== want.target_type ||
    am.allocation !== want.allocation ||
    Number(am.value) !== want.value ||
    !sameRules(am.target_rules ?? [], want.target_rules)
  ) {
    problems.push(`promotion discount differs from ${WEBSITE_SUNDAY_PERCENT}% off items, toys and the Babe Trio left out`)
  }
  if (problems.length) {
    // Still tie it to its Sunday window: an unlinked promotion runs every day.
    if (promo.campaign_id !== campaign.id) await deps.updatePromotion(promo.id, { campaign_id: campaign.id })
    return { status: "drift", sunday, problems }
  }

  if (promo.campaign_id !== campaign.id) {
    await deps.updatePromotion(promo.id, { campaign_id: campaign.id })
    changed.push("promotion linked to campaign")
  }
  if (promo.status !== "active") {
    await deps.updatePromotion(promo.id, { status: "active" })
    changed.push("promotion activated")
  }
  return { status: "ok", sunday, changed }
}

// ---------- alerts (job → Telegram) ----------

export type WebsiteSundayAlert = { kind: "invalid-from" | "drift" | "saturday"; text: string }

/**
 * What the hourly job should say out loud (spec §2): a mistyped switch that
 * silently turns the offer off, a hand-changed promotion, and the Saturday
 * safety net (tomorrow's window must be set).
 */
export function websiteSundayAlerts(env: Env, res: EnsureResult, nowMs: number): WebsiteSundayAlert[] {
  const alerts: WebsiteSundayAlert[] = []
  const raw = env.WEBSITE_SUNDAY_FROM?.trim() ?? ""
  const from = websiteSundayFrom(env)
  if (raw !== "" && from == null) {
    alerts.push({
      kind: "invalid-from",
      text: `WEBSITE_SUNDAY_FROM="${raw}" is not a Sunday date (YYYY-MM-DD): Website Sunday is OFF, but the website may still advertise it.`,
    })
  }
  if (res.status === "drift") {
    alerts.push({ kind: "drift", text: res.problems.join("\n") })
  }
  const muDayMs = Math.floor((nowMs + MU_OFFSET_MS) / DAY_MS) * DAY_MS
  const isSaturday = new Date(muDayMs).getUTCDay() === 6
  if (isSaturday && from != null) {
    const tomorrow = utcMsToIsoDate(muDayMs + DAY_MS)
    const setForTomorrow = res.status === "ok" && res.sunday === tomorrow
    if (tomorrow >= from && !setForTomorrow) {
      alerts.push({ kind: "saturday", text: `Tomorrow (${tomorrow}) the 10% is NOT set: check WEBSITE-SUNDAY in the Medusa admin.` })
    }
  }
  return alerts
}
