import type { CreatePromotionDTO, MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { escapeTelegramHtml, sendTelegram } from "../lib/telegram"
import {
  WEBSITE_SUNDAY_CAMPAIGN,
  WEBSITE_SUNDAY_CODE,
  ensureWebsiteSunday,
  websiteSundayAlerts,
  type EnsureDeps,
  type PromoSnapshot,
  type RuleSnapshot,
} from "../lib/website-sunday"

const TOYS_HANDLE = "toys"
const MU_OFFSET_MS = 4 * 60 * 60 * 1000

// One alert per kind per Mauritius day: the job runs hourly.
const alerted = new Set<string>()

function muDate(nowMs: number): string {
  return new Date(nowMs + MU_OFFSET_MS).toISOString().slice(0, 10)
}

async function alertOnce(kind: string, nowMs: number, text: string): Promise<void> {
  const key = `${muDate(nowMs)}:${kind}`
  if (alerted.has(key)) return
  alerted.add(key)
  await sendTelegram(text)
}

type RawRule = { attribute: string; operator: string; values?: { value: string }[] | null }

function toRules(rules: RawRule[] | null | undefined): RuleSnapshot[] {
  return (rules ?? []).map((r) => ({
    attribute: r.attribute,
    operator: r.operator,
    values: (r.values ?? []).map((v) => String(v.value)),
  }))
}

export function websiteSundayDeps(container: MedusaContainer): EnsureDeps {
  const promotions = container.resolve(Modules.PROMOTION)
  const products = container.resolve(Modules.PRODUCT)
  return {
    async findCampaign() {
      const [c] = await promotions.listCampaigns({ campaign_identifier: [WEBSITE_SUNDAY_CAMPAIGN] })
      return c ? { id: c.id, starts_at: c.starts_at ?? null, ends_at: c.ends_at ?? null } : null
    },
    async createCampaign(input) {
      const c = await promotions.createCampaigns({
        ...input,
        starts_at: new Date(input.starts_at),
        ends_at: new Date(input.ends_at),
      })
      return { id: c.id }
    },
    async updateCampaign(id, window) {
      await promotions.updateCampaigns({
        id,
        starts_at: new Date(window.starts_at),
        ends_at: new Date(window.ends_at),
      })
    },
    async findPromotion() {
      const [p] = await promotions.listPromotions(
        { code: WEBSITE_SUNDAY_CODE },
        {
          relations: [
            "campaign",
            "rules",
            "rules.values",
            "application_method",
            "application_method.target_rules",
            "application_method.target_rules.values",
          ],
        },
      )
      if (!p) return null
      const am = p.application_method as
        | { type: string; target_type: string; allocation?: string | null; value?: unknown; target_rules?: RawRule[] }
        | undefined
      const snapshot: PromoSnapshot = {
        id: p.id,
        status: String(p.status),
        campaign_id: (p as { campaign_id?: string | null }).campaign_id ?? p.campaign?.id ?? null,
        rules: toRules(p.rules as RawRule[]),
        application_method: am
          ? {
              type: am.type,
              target_type: am.target_type,
              allocation: am.allocation ?? null,
              value: Number(am.value),
              target_rules: toRules(am.target_rules),
            }
          : null,
      }
      return snapshot
    },
    async createPromotion(input) {
      // Same shape as CreatePromotionDTO; only the rule operator is typed as
      // a plain string in DesiredPromotion ("eq" / "ne" here).
      const p = await promotions.createPromotions(input as unknown as CreatePromotionDTO)
      return { id: p.id }
    },
    async updatePromotion(id, patch) {
      await promotions.updatePromotions({ id, ...patch })
    },
    async toysCategoryId() {
      const [cat] = await products.listProductCategories({ handle: TOYS_HANDLE })
      if (!cat) throw new Error(`product category "${TOYS_HANDLE}" not found`)
      return cat.id
    },
  }
}

/**
 * Keeps the Website Sunday promotion on the current or next Mauritius Sunday
 * (spec 2026-12-14-website-sunday-design.md §2). Hourly and idempotent, so a
 * redeploy or a missed run fixes itself within the hour.
 */
export default async function websiteSundayWindow(container: MedusaContainer): Promise<void> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const nowMs = Date.now()
  try {
    const res = await ensureWebsiteSunday(websiteSundayDeps(container), process.env, nowMs)
    if (res.status === "off") logger.info("[website-sunday] off (WEBSITE_SUNDAY_FROM empty or not a Sunday)")
    else if (res.status === "drift") logger.warn(`[website-sunday] drift for ${res.sunday}: ${res.problems.join("; ")}`)
    else if (res.changed.length) logger.info(`[website-sunday] ${res.sunday}: ${res.changed.join(", ")}`)

    const TITLES = {
      "invalid-from": "Website Sunday switch is mistyped",
      drift: "Website Sunday promotion was changed by hand",
      saturday: "Website Sunday is not set for tomorrow",
    } as const
    for (const alert of websiteSundayAlerts(process.env, res, nowMs)) {
      logger.warn(`[website-sunday] ${alert.kind}: ${alert.text}`)
      await alertOnce(
        alert.kind,
        nowMs,
        `⚠️ <b>${TITLES[alert.kind]}</b>\n${escapeTelegramHtml(alert.text)}\n\nPromotion: ${WEBSITE_SUNDAY_CODE} in the Medusa admin.`,
      )
    }
  } catch (err) {
    const msg = (err as Error)?.message ?? String(err)
    logger.error(`[website-sunday] failed: ${msg}`)
    await alertOnce(
      "error",
      nowMs,
      `⚠️ <b>Website Sunday job failed</b>\n${escapeTelegramHtml(msg)}\n\nThe 10% may not be set for next Sunday. It retries every hour.`,
    )
  }
}

export const config = {
  name: "website-sunday-window",
  schedule: "20 * * * *",
}
