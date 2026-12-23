import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import {
  addAfterDarkSlot,
  afterDarkTelegramLine,
  countNeedsSwap,
  type AfterDarkPlanResult,
} from "../lib/afterdark-story"
import { createAfterDarkStockReader } from "../lib/afterdark-stock"
import { addSundayStorySlot, sundayTelegramLine, type SundayPlanResult } from "../lib/sunday-story"
import { mauritiusTomorrow } from "../lib/mauritius-date"
import { resolveFillerForDate } from "../lib/stories-filler"
import { escapeTelegramHtml, sendTelegram } from "../lib/telegram"
import { STORIES_MODULE } from "../modules/stories"
import { createStoryPickDeps } from "../lib/story-pick-deps"
import { activeFocusTag, countEligibleFocus } from "../modules/stories/focus"
import type StoriesModuleService from "../modules/stories/service"
import {
  batchRenderPlan,
  summarizeBatch,
} from "../modules/stories-render/batch"
import {
  createCloudDeps,
  dispatchPlan,
  summarizeDispatch,
} from "../modules/stories-render/cloud/dispatch"
import { resolveRenderMode } from "../modules/stories-render/cloud/mode"
import { lingerieLineProblem } from "../modules/stories-render/lingerie-line"

const ADMIN_URL = process.env.ADMIN_URL ?? "https://api.dollupboutique.com/app"

/**
 * Daily auto-pilot for the story planner:
 *   1. resolve tomorrow's MU date
 *   2. skip if a plan already exists for that date
 *   3. read settings.default_distribution + default_schedule
 *   4. create plan + regenerate (pick products + snapshot)
 *   5. batch-render every slot via the picker
 *   6. ping Telegram with the result
 *
 * Idempotent: re-running on the same day after a plan is created is a no-op.
 * Settings act as the kill-switch — if default_distribution or
 * default_schedule are empty / mismatched, the job logs + alerts and exits
 * without creating anything.
 */
export default async function createTomorrowPlan(
  container: MedusaContainer,
): Promise<void> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const stories = container.resolve<StoriesModuleService>(STORIES_MODULE)

  const planDate = mauritiusTomorrow()

  const existing = await stories.listStoryPlans(
    { plan_date: planDate } as any,
    { take: 1 },
  )
  if (existing.length > 0) {
    logger.info(
      `[auto-plan] ${planDate} already has plan ${existing[0].id} — skipping`,
    )
    return
  }

  const settings = await stories.getSettings()
  const totalSlots = settings.default_distribution.reduce(
    (sum, bucket) => sum + bucket.count,
    0,
  )

  if (totalSlots === 0 || settings.default_schedule.length === 0) {
    logger.warn(
      `[auto-plan] settings.default_distribution and default_schedule must be configured before auto-plan runs; skipping ${planDate}`,
    )
    return
  }

  if (totalSlots !== settings.default_schedule.length) {
    const msg =
      `default_distribution count sum (${totalSlots}) doesn't match default_schedule length (${settings.default_schedule.length})`
    logger.error(`[auto-plan] ${msg} — fix in /settings/stories`)
    await sendTelegram(
      `⚠️ <b>Auto-plan skipped for ${escapeTelegramHtml(planDate)}</b>\n\n${escapeTelegramHtml(msg)}\n\nFix in <a href="${ADMIN_URL}/settings/stories">/settings/stories</a>.`,
    )
    return
  }

  let plan
  try {
    plan = await stories.createPlan({
      plan_date: planDate,
      category_distribution: settings.default_distribution,
      scheduled_times: settings.default_schedule,
      notes: "auto-created by create-tomorrow-plan cron",
    })
  } catch (err) {
    const msg = (err as Error)?.message ?? "createPlan failed"
    logger.error(`[auto-plan] failed to create plan for ${planDate}: ${msg}`)
    await sendTelegram(
      `⚠️ Auto-plan create-plan failed for ${escapeTelegramHtml(planDate)}: ${escapeTelegramHtml(msg)}`,
    )
    return
  }

  const pickDeps = createStoryPickDeps(container)
  try {
    await stories.regeneratePlan(plan.id, pickDeps)
  } catch (err) {
    const msg = (err as Error)?.message ?? "regeneratePlan failed"
    logger.error(`[auto-plan] regenerate failed for plan ${plan.id}: ${msg}`)
    await sendTelegram(
      `⚠️ Auto-plan regenerate failed for ${escapeTelegramHtml(planDate)}: ${escapeTelegramHtml(msg)}`,
    )
    return
  }

  // A new-collection focus that matches nothing silently falls back to older
  // stock: tell the owner instead.
  const focusTag = activeFocusTag(settings, planDate)
  if (focusTag) {
    try {
      const eligible = countEligibleFocus(await pickDeps.productSource({}), focusTag)
      if (eligible === 0) {
        await sendTelegram(
          [
            `⚠️ <b>New-collection focus is on (${escapeTelegramHtml(focusTag)}) but no live, in-stock product carries that tag</b>`,
            `Stories for ${escapeTelegramHtml(planDate)} used older stock. Tag the collection or fix the tag in Settings → Stories.`,
          ].join("\n"),
        )
      }
    } catch (err) {
      logger.error(`[auto-plan] focus check failed: ${(err as Error)?.message ?? err}`)
    }
  }

  // Weekly editorial filler (e.g. how-to-order on Mondays). Env-gated:
  // STORIES_FILLER_WEEKDAY=1 → fires every Monday. Disabled by default.
  const fillerConfig = resolveFillerForDate(planDate, process.env)
  if (fillerConfig) {
    try {
      const scheduledAt = new Date(
        `${planDate}T${fillerConfig.scheduledTime}:00+04:00`,
      )
      const result = await stories.addFillerSlot({
        plan_id: plan.id,
        template_slug: fillerConfig.templateSlug,
        scheduled_at: scheduledAt,
      })
      logger.info(
        `[auto-plan] appended filler slot ${result.slot_id} (template=${fillerConfig.templateSlug}, time=${fillerConfig.scheduledTime}) to plan ${plan.id}`,
      )
    } catch (err) {
      // Filler failure must not block the main plan — log + continue
      const msg = (err as Error)?.message ?? "addFillerSlot failed"
      logger.error(`[auto-plan] filler slot failed for plan ${plan.id}: ${msg}`)
    }
  }

  // After Dark story every 2nd day (STORIES_AFTERDARK_FROM). Env-gated, off by
  // default. A failure is logged and never blocks the main plan.
  let afterDark: AfterDarkPlanResult = { status: "off" }
  try {
    afterDark = await addAfterDarkSlot({
      planId: plan.id,
      planDate,
      env: process.env,
      readStock: createAfterDarkStockReader(container),
      addFillerSlot: (input) => stories.addFillerSlot(input),
    })
    if (afterDark.status === "added") {
      logger.info(
        `[auto-plan] appended After Dark slot ${afterDark.slot_id} (template=${afterDark.template_slug}, time=${afterDark.time}) to plan ${plan.id}`,
      )
      if (afterDark.sold_out.length > 0) {
        logger.warn(`[auto-plan] After Dark stories out of the rotation (no stock, or unpublished): ${afterDark.sold_out.join(", ")}`)
      }
    } else if (afterDark.status === "sold_out") {
      logger.warn(`[auto-plan] After Dark story skipped for ${planDate}: no stock for any story (or unpublished)`)
    }
  } catch (err) {
    const msg = (err as Error)?.message ?? "addAfterDarkSlot failed"
    logger.error(`[auto-plan] after-dark slot failed for plan ${plan.id}: ${msg}`)
    afterDark = { status: "error", message: msg }
  }
  const afterDarkLine = afterDarkTelegramLine(afterDark)

  // Website Sunday story every Sunday morning (WEBSITE_SUNDAY_FROM, the same
  // switch as the 10% itself). A failure is logged and never blocks the plan.
  let sundayStory: SundayPlanResult = { status: "off" }
  try {
    sundayStory = await addSundayStorySlot({
      planId: plan.id,
      planDate,
      env: process.env,
      addFillerSlot: (input) => stories.addFillerSlot(input),
    })
    if (sundayStory.status === "added") {
      logger.info(
        `[auto-plan] appended Website Sunday slot ${sundayStory.slot_id} (time=${sundayStory.time}) to plan ${plan.id}`,
      )
    }
  } catch (err) {
    const msg = (err as Error)?.message ?? "addSundayStorySlot failed"
    logger.error(`[auto-plan] website-sunday slot failed for plan ${plan.id}: ${msg}`)
    sundayStory = { status: "error", message: msg }
  }
  const sundayLine = sundayTelegramLine(sundayStory)
  // A lingerie line too long for the one-line band is dropped by the picker:
  // say so every day until the wording is fixed in Coolify.
  const lingerieProblem = lingerieLineProblem(process.env.STORIES_LINGERIE_LINE)
  const lingerieLineWarning = lingerieProblem ? `⚠️ ${escapeTelegramHtml(lingerieProblem)}` : null

  // Count slots that came back without a product (no eligible match) so the
  // Telegram message can flag exactly how many tiles need manual swap before
  // tomorrow's publish window opens. Filler slots (After Dark, how-to-order)
  // have no product on purpose and don't count.
  const filledSlots = await stories.listStorySlots({ plan_id: plan.id })
  const noProductCount = countNeedsSwap(filledSlots)

  // When STORIES_RENDER_REMOTE_ONLY=true, the Coolify backend container does
  // NOT attempt to render — chrome-headless-shell + ffmpeg are too heavy for
  // a webshop-sized container (1.4 fps captured vs. 30 fps needed). Plan +
  // product picking still runs here; rendering is handed off to the local
  // CLI (src/scripts/local-render-stories.ts) running on a developer
  // laptop, which polls and renders any slot without metadata.render.
  const renderMode = resolveRenderMode()

  // Cloud mode: hand every slot to the render service, then report.
  if (renderMode === "cloud") {
    let deps
    try {
      deps = createCloudDeps(container)
    } catch (err) {
      const msg = (err as Error)?.message ?? "cloud config error"
      logger.error(`[auto-plan] cloud render not configured for plan ${plan.id}: ${msg}`)
      await sendTelegram(
        `⚠️ Cloud render is not configured: ${escapeTelegramHtml(msg)}`,
      )
      return
    }
    let summary
    try {
      summary = summarizeDispatch(await dispatchPlan(deps, plan.id, { kind: "prod" }))
    } catch (err) {
      const msg = (err as Error)?.message ?? "cloud dispatch failed"
      logger.error(`[auto-plan] cloud dispatch failed for plan ${plan.id}: ${msg}`)
      await sendTelegram(
        [
          `⚠️ <b>Cloud render dispatch failed for ${escapeTelegramHtml(planDate)}</b>: ${escapeTelegramHtml(msg)}`,
          "The sweeper retries every 5 minutes. To roll back: STORIES_RENDER_MODE=local.",
        ].join("\n"),
      )
      return
    }
    logger.info(
      `[auto-plan] ${planDate}: plan ${plan.id} created with ${filledSlots.length} slot(s), cloud: ${summary.sent} sent, ${summary.failed} failed`,
    )
    await sendTelegram(
      [
        `📅 <b>Plan ready for ${escapeTelegramHtml(planDate)}</b>`,
        "",
        `📦 Slots: ${filledSlots.length}`,
        noProductCount > 0
          ? `🛒 Need manual swap (no eligible product): ${noProductCount}`
          : null,
        afterDarkLine && escapeTelegramHtml(afterDarkLine),
        sundayLine && escapeTelegramHtml(sundayLine),
        lingerieLineWarning,
        "",
        `☁️ Rendering in the cloud: ${summary.sent} sent`,
        summary.failed > 0
          ? `⚠️ Not sent yet, retrying: ${summary.failed}`
          : null,
        "",
        `<a href="${ADMIN_URL}/stories/${planDate}">Open in admin</a>`,
      ]
        .filter((l): l is string => l !== null)
        .join("\n"),
    )
    return
  }

  if (process.env.STORIES_RENDER_REMOTE_ONLY === "true") {
    // Shadow mode: also send the plan to the cloud as shadow jobs. Never
    // throws; plan creation and today's message must survive any failure.
    let shadowLine: string | null = null
    if (renderMode === "shadow") {
      try {
        const deps = createCloudDeps(container)
        const shadow = summarizeDispatch(
          await dispatchPlan(deps, plan.id, { kind: "shadow" }),
        )
        shadowLine = `🧪 Shadow: ${shadow.sent} sent to the cloud`
      } catch (err) {
        logger.error(
          `[auto-plan] shadow dispatch failed for plan ${plan.id}: ${(err as Error)?.message ?? err}`,
        )
      }
    }
    logger.info(
      `[auto-plan] ${planDate}: plan ${plan.id} created with ${filledSlots.length} slot(s), rendering deferred to local CLI (STORIES_RENDER_REMOTE_ONLY=true)`,
    )
    await sendTelegram(
      [
        `📅 <b>Plan ready for ${escapeTelegramHtml(planDate)}</b>`,
        "",
        `📦 Slots: ${filledSlots.length}`,
        noProductCount > 0
          ? `🛒 Need manual swap (no eligible product): ${noProductCount}`
          : null,
        afterDarkLine && escapeTelegramHtml(afterDarkLine),
        sundayLine && escapeTelegramHtml(sundayLine),
        lingerieLineWarning,
        "",
        `⏳ Rendering will run on the local CLI next time it polls.`,
        shadowLine,
        "",
        `<a href="${ADMIN_URL}/stories/${planDate}">Open in admin</a>`,
      ]
        .filter((l): l is string => l !== null)
        .join("\n"),
    )
    return
  }

  let renderResults
  try {
    renderResults = await batchRenderPlan(container, plan.id)
  } catch (err) {
    const msg = (err as Error)?.message ?? "batchRenderPlan failed"
    logger.error(`[auto-plan] batch render failed for plan ${plan.id}: ${msg}`)
    await sendTelegram(
      `⚠️ Auto-plan batch render failed for ${escapeTelegramHtml(planDate)}: ${escapeTelegramHtml(msg)}`,
    )
    return
  }

  const summary = summarizeBatch(renderResults)
  logger.info(
    `[auto-plan] ${planDate}: created plan ${plan.id}, rendered ${summary.ok}, skipped ${summary.skipped}, errors ${summary.error}, no-product slots ${noProductCount}`,
  )

  const lines = [
    `🎬 <b>Stories ready for ${escapeTelegramHtml(planDate)}</b>`,
    "",
    `✅ Rendered: ${summary.ok}`,
    summary.skipped > 0 ? `⏭ Skipped: ${summary.skipped}` : null,
    summary.error > 0 ? `❌ Errors: ${summary.error}` : null,
    noProductCount > 0
      ? `🛒 Need manual swap (no eligible product): ${noProductCount}`
      : null,
    afterDarkLine && escapeTelegramHtml(afterDarkLine),
    lingerieLineWarning,
    "",
    `<a href="${ADMIN_URL}/stories/${planDate}">Open in admin</a>`,
  ].filter((l): l is string => l !== null)

  await sendTelegram(lines.join("\n"))
}

export const config = {
  name: "create-tomorrow-plan",
  // 14:00 UTC = 18:00 Mauritius (UTC+4, no DST). Daily.
  schedule: "0 14 * * *",
}
