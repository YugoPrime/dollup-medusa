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

export function desiredApplicationMethod(toysCategoryId: string): DesiredPromotion["application_method"] {
  return {
    type: "percentage",
    target_type: "items",
    allocation: "across",
    value: WEBSITE_SUNDAY_PERCENT,
    // "ne" on a list passes only when none of the item's categories is in it.
    target_rules: [{ attribute: "items.product.categories.id", operator: "ne", values: [toysCategoryId] }],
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
  // someone changed them in the admin on purpose or by mistake. Say so.
  const problems: string[] = []
  if (!sameRules(promo.rules, desiredRules())) {
    problems.push("promotion rules differ from the website-only rule")
  }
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
    problems.push(`promotion discount differs from ${WEBSITE_SUNDAY_PERCENT}% off items, toys left out`)
  }
  if (problems.length) return { status: "drift", sunday, problems }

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
