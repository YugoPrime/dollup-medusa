import {
  InjectManager,
  InjectTransactionManager,
  MedusaContext,
  MedusaService,
} from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import type { EntityManager } from "@medusajs/framework/mikro-orm/knex"

import StoryPlan from "./models/story-plan"
import StorySlot from "./models/story-slot"
import PublicationLog from "./models/publication-log"
import StorySettings from "./models/story-settings"
import { buildSnapshot, type ProductLike } from "./snapshot"
import { DEFAULT_WEIGHTING, type WeightingConfig } from "./picker-weighting"
import { slotsToClearOnRegenerate } from "./filler-keep"
import { activeFocusTag } from "./focus"
import { chooseSlotProduct } from "./slot-choice"
import { dropRenderKeysSql, mergeSlotMetadataSql, type JobStateGuard } from "./slot-metadata-sql"
import { clearSlotProductUpdate, swapSlotUpdate } from "./slot-update"

export const STORY_SETTINGS_ID = "story_settings"

// Mauritius is UTC+4 with no DST. Plan dates are stored as MU local calendar
// dates ("YYYY-MM-DD"); using UTC here would shift "today" by a day during the
// 20:00–24:00 UTC window (i.e., 00:00–04:00 Mauritius local time).
const MU_OFFSET_MS = 4 * 60 * 60 * 1000
function todayIsoMauritius(): string {
  return new Date(Date.now() + MU_OFFSET_MS).toISOString().slice(0, 10)
}

export type StorySettingsDTO = {
  id: string
  anti_repeat_days: number
  caption_template: string
  default_distribution: Array<{ category_id: string; count: number }>
  default_schedule: string[]
  stock_alert_threshold: number
  /** Auto-picker bias toward the newest collection (see picker-weighting.ts).
   *  collection_boost is the weight multiplier for products created within
   *  collection_boost_days; 1 = pure random. */
  collection_boost: number
  collection_boost_days: number
  /** New-collection focus tag (see focus.ts); null = off. */
  focus_tag: string | null
  /** Last focus day, "YYYY-MM-DD" MU, inclusive; null = no end. */
  focus_until: string | null
}

/** How the picker chooses: recency weighting plus the new-collection focus. */
export type PickPolicy = {
  weighting: WeightingConfig
  focus_tag: string | null
  focus_until: string | null
}

/** What the picker needs from outside the stories module. */
export type PickDeps = {
  productSource: (filter: { category_id?: string }) => Promise<ProductLike[]>
  /** Product ids of that day's grid post; stories must never repeat them. */
  gridProductIdsForDate?: (planDate: string) => Promise<string[]>
}

export type UpdateStorySettingsInput = Partial<Omit<StorySettingsDTO, "id">>

export type CreatePlanInput = {
  plan_date: string  // ISO date
  category_distribution: Array<{ category_id: string; count: number }>
  scheduled_times: string[]  // "HH:mm"
  notes?: string | null
}

export type CreateBatchPlansInput = {
  start_date: string  // ISO date for day 0
  days: number        // 1..31
  category_distribution: Array<{ category_id: string; count: number }>
  scheduled_times: string[]
  notes?: string | null
}

export type StoryPlanDTO = {
  id: string
  plan_date: string
  total_slots: number
  status: string
  category_distribution: Array<{ category_id: string; count: number }>
  scheduled_times: string[]
  notes: string | null
}

export type StockAlert = {
  slot_id: string
  plan_id: string
  plan_date: string
  slot_index: number
  scheduled_at: string
  product_id: string
  product_name: string
  current_stock: number
  threshold: number
}

export const DEFAULT_STORY_SETTINGS: Omit<StorySettingsDTO, "id"> = {
  anti_repeat_days: 7,
  caption_template: "{name} — Rs {price} · {sizes} · {link}",
  default_distribution: [],
  default_schedule: [],
  stock_alert_threshold: 0,
  collection_boost: DEFAULT_WEIGHTING.collection_boost,
  collection_boost_days: DEFAULT_WEIGHTING.collection_boost_days,
  focus_tag: null,
  focus_until: null,
}

/**
 * The manager raw SQL must run on. Inside a transaction @InjectManager still
 * sets `manager` to a fresh fork outside it; the caller's transaction is on
 * `transactionManager`.
 */
function activeManager(sharedContext?: Context<EntityManager>): EntityManager {
  return (sharedContext!.transactionManager ?? sharedContext!.manager!) as EntityManager
}

class StoriesModuleService extends MedusaService({
  StoryPlan,
  StorySlot,
  PublicationLog,
  StorySettings,
}) {
  async getSettings(): Promise<StorySettingsDTO> {
    const existing = await this.listStorySettings({ id: STORY_SETTINGS_ID })
    if (existing[0]) return existing[0] as unknown as StorySettingsDTO

    const created = await this.createStorySettings({
      id: STORY_SETTINGS_ID,
      ...DEFAULT_STORY_SETTINGS,
    } as unknown as Parameters<this["createStorySettings"]>[0])
    return created as unknown as StorySettingsDTO
  }

  async updateSettings(
    input: UpdateStorySettingsInput,
  ): Promise<StorySettingsDTO> {
    await this.getSettings()
    const updated = await this.updateStorySettings({
      id: STORY_SETTINGS_ID,
      ...input,
    } as unknown as Parameters<this["updateStorySettings"]>[0])
    return updated as unknown as StorySettingsDTO
  }

  async createPlan(input: CreatePlanInput): Promise<StoryPlanDTO> {
    const total = input.category_distribution.reduce((s, b) => s + b.count, 0)
    if (total !== input.scheduled_times.length) {
      throw new Error(
        `scheduled_times length (${input.scheduled_times.length}) must equal sum of distribution counts (${total})`,
      )
    }
    const created = await this.createStoryPlans({
      plan_date: input.plan_date,
      total_slots: total,
      category_distribution: input.category_distribution,
      scheduled_times: input.scheduled_times,
      status: "draft",
      notes: input.notes ?? null,
    } as unknown as Parameters<this["createStoryPlans"]>[0])
    return created as unknown as StoryPlanDTO
  }

  /**
   * Stamps slot.posted_at, writes a publication_log row, and (if it was the
   * last unposted slot of its plan) flips plan.status from active → completed.
   * On the first markPosted of a plan, also flips draft → active.
   */
  async markPosted(slotId: string): Promise<void> {
    const [slot] = await this.listStorySlots({ id: slotId })
    if (!slot) throw new Error(`Slot ${slotId} not found`)
    if (slot.posted_at) return  // idempotent

    const now = new Date()

    await this.updateStorySlots({ id: slotId, posted_at: now })
    // Filler slots (e.g. how-to-order) have product_id=null by design — skip
    // the publication_log row in that case. The log table's anti-repeat use
    // only cares about real products. Without this guard, IG publish succeeds
    // but markPosted throws, the cron retries, and the same filler gets
    // posted multiple times until MAX_ATTEMPTS.
    if (slot.product_id) {
      await this.createPublicationLogs({
        product_id: slot.product_id,
        slot_id: slot.id,
        posted_at: now,
      })
    }

    const [plan] = await this.listStoryPlans({ id: slot.plan_id })
    const allSlots = await this.listStorySlots({ plan_id: plan.id })
    const allPosted = allSlots.every((s) => s.id === slotId || s.posted_at)
    if (plan.status === "draft") {
      await this.updateStoryPlans({ id: plan.id, status: allPosted ? "completed" : "active" })
    } else if (plan.status === "active" && allPosted) {
      await this.updateStoryPlans({ id: plan.id, status: "completed" })
    }
  }

  async unmark(slotId: string): Promise<void> {
    const [slot] = await this.listStorySlots({ id: slotId })
    if (!slot) throw new Error(`Slot ${slotId} not found`)
    if (!slot.posted_at) return  // idempotent

    await this.updateStorySlots({ id: slotId, posted_at: null })
    const logs = await this.listPublicationLogs({ slot_id: slotId })
    for (const log of logs) await this.deletePublicationLogs(log.id)

    const [plan] = await this.listStoryPlans({ id: slot.plan_id })
    if (plan.status === "completed") {
      await this.updateStoryPlans({ id: plan.id, status: "active" })
    }
  }

  async rescheduleSlot(slotId: string, scheduledAt: Date): Promise<void> {
    const [slot] = await this.listStorySlots({ id: slotId })
    if (!slot) throw new Error(`Slot ${slotId} not found`)
    if (slot.posted_at) throw new Error("Cannot reschedule a posted slot")
    await this.updateStorySlots({ id: slotId, scheduled_at: scheduledAt })
  }

  /** Removes all render_* metadata (atomic). Runs before a swap/clear so a stale render callback fails its job guard. */
  @InjectManager()
  protected async dropRenderKeys(
    slotId: string,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<void> {
    const { sql, params } = dropRenderKeysSql(slotId)
    const rows = await activeManager(sharedContext).execute(sql, params)
    if (!rows.length) throw new Error(`Slot ${slotId} not found`)
  }

  /**
   * Drops the render keys, then puts the product on, in ONE transaction. A prod
   * dispatch stamp (guarded on product_id + pick_attempt as read) waits on the
   * row lock and then finds the new product, so it cannot re-attach the old
   * product's job. Keep this order: product first would let a sweep between the
   * two statements resend the old job and pass the new guard.
   */
  @InjectTransactionManager()
  async swapSlotProduct(
    slotId: string,
    product: ProductLike,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<void> {
    const [slot] = await this.listStorySlots({ id: slotId }, {}, sharedContext)
    if (!slot) throw new Error(`Slot ${slotId} not found`)
    if (slot.posted_at) throw new Error("Cannot swap product on a posted slot")
    await this.dropRenderKeys(slotId, sharedContext)
    await this.updateStorySlots(
      swapSlotUpdate(slot, product) as unknown as Parameters<this["updateStorySlots"]>[0],
      sharedContext,
    )
  }

  /** Leaves an unposted slot with no product (and no render), so it can't post. One transaction, like swapSlotProduct. */
  @InjectTransactionManager()
  async clearSlotProduct(
    slotId: string,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<void> {
    const [slot] = await this.listStorySlots({ id: slotId }, {}, sharedContext)
    if (!slot) throw new Error(`Slot ${slotId} not found`)
    if (slot.posted_at) throw new Error("Cannot clear a posted slot")
    await this.dropRenderKeys(slotId, sharedContext)
    await this.updateStorySlots(
      clearSlotProductUpdate(slot) as unknown as Parameters<this["updateStorySlots"]>[0],
      sharedContext,
    )
  }

  /** Atomic jsonb merge (see slot-metadata-sql.ts). Throws if no live slot matched. */
  @InjectManager()
  async updateSlotMetadata(
    slotId: string,
    patch: Record<string, unknown>,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<void> {
    const { sql, params } = mergeSlotMetadataSql(slotId, patch)
    const rows = await activeManager(sharedContext).execute(sql, params)
    if (!rows.length) throw new Error(`Slot ${slotId} not found`)
  }

  /**
   * Like updateSlotMetadata, but writes only while the slot is unposted, live and
   * its metadata.render_job.job_id is `jobId` (and render_job.state matches `state`, if given). Returns whether a row changed.
   */
  @InjectManager()
  async updateSlotMetadataIfJob(
    slotId: string,
    jobId: string,
    patch: Record<string, unknown>,
    state?: JobStateGuard,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<boolean> {
    const { sql, params } = mergeSlotMetadataSql(slotId, patch, { jobId, state })
    const rows = await activeManager(sharedContext).execute(sql, params)
    return rows.length > 0
  }

  /**
   * Like updateSlotMetadata, but writes only while the live slot still has the
   * product_id and pick_attempt in `expect` (the slot as the caller read it). A
   * swap bumps pick_attempt and a clear nulls product_id, so either one makes
   * this a no-op. Returns whether a row changed.
   */
  @InjectManager()
  async updateSlotMetadataIfUnchanged(
    slotId: string,
    expect: { product_id: string | null; pick_attempt: number | null },
    patch: Record<string, unknown>,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<boolean> {
    const { sql, params } = mergeSlotMetadataSql(slotId, patch, undefined, {
      productId: expect.product_id,
      pickAttempt: expect.pick_attempt,
    })
    const rows = await activeManager(sharedContext).execute(sql, params)
    return rows.length > 0
  }

  /**
   * Compare-and-set claim: writes metadata[key] = value only while that key holds
   * anything else, so of two overlapping callers exactly one wins. Scoped to an
   * unposted slot whose render job is `on.jobId` (in `on.state`, if given); with
   * `jobId: null`, to a slot with no render job that still has the product_id and
   * pick_attempt as read. Returns whether this call won the claim.
   */
  @InjectManager()
  async claimSlotMetadata(
    slotId: string,
    key: string,
    value: string,
    on:
      | { jobId: string; state?: JobStateGuard }
      | { jobId: null; product_id: string | null; pick_attempt: number | null },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<boolean> {
    const claim = { key, value }
    const { sql, params } =
      on.jobId === null
        ? mergeSlotMetadataSql(
            slotId,
            { [key]: value },
            { jobId: null },
            { productId: on.product_id, pickAttempt: on.pick_attempt },
            claim,
          )
        : mergeSlotMetadataSql(
            slotId,
            { [key]: value },
            { jobId: on.jobId, state: on.state },
            undefined,
            claim,
          )
    const rows = await activeManager(sharedContext).execute(sql, params)
    return rows.length > 0
  }

  /**
   * Returns deduped product IDs that have been posted within the last
   * `days` days. Used by the picker to enforce anti-repeat.
   */
  async getExcludedProductIds(days: number): Promise<string[]> {
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    const logs = await this.listPublicationLogs(
      { posted_at: { $gte: cutoff } },
      { take: 10000 },
    )
    return Array.from(new Set(logs.map((l) => l.product_id)))
  }

  /**
   * Internal: picks products for every un-posted slot of one plan and writes
   * them. Mutates `excluded` by adding picked ids — caller can carry the set
   * across multiple plan calls (used by createBatchPlans).
   */
  private async pickProductsForPlan(
    planId: string,
    deps: PickDeps,
    excluded: Set<string>,
    policy: PickPolicy,
  ): Promise<void> {
    const [plan] = await this.listStoryPlans({ id: planId })
    if (!plan) throw new Error(`Plan ${planId} not found`)
    if (plan.status === "completed")
      throw new Error("Plan is completed; cannot regenerate")

    const allSlots = await this.listStorySlots({ plan_id: planId })
    const postedSlots = allSlots.filter((s) => s.posted_at)
    const postedIndices = new Set(postedSlots.map((s) => s.slot_index))
    for (const id of postedSlots.map((s) => s.product_id).filter((x): x is string => Boolean(x))) {
      excluded.add(id)
    }

    // Keep forced-template fillers (After Dark, how-to-order): they carry no
    // product, the walker below never re-adds them, and their slot_index sits
    // above the distribution's range so the refill can't collide with them.
    for (const s of slotsToClearOnRegenerate(allSlots)) await this.deleteStorySlots(s.id)

    type ToFill = { slot_index: number; category_id: string }
    const toFill: ToFill[] = []
    let walker = 0
    const distribution = plan.category_distribution as unknown as Array<{
      category_id: string
      count: number
    }>
    for (const bucket of distribution) {
      for (let i = 0; i < bucket.count; i++) {
        if (!postedIndices.has(walker)) {
          toFill.push({ slot_index: walker, category_id: bucket.category_id })
        }
        walker++
      }
    }
    const scheduledTimes = plan.scheduled_times as unknown as string[]

    const planDate = plan.plan_date as unknown as string | Date
    const planYmd =
      typeof planDate === "string" ? planDate.slice(0, 10) : planDate.toISOString().slice(0, 10)
    const focusTag = activeFocusTag(policy, planYmd)
    // That day's grid post: excluded for this plan only, never added to the
    // shared anti-repeat set (other days may still use it).
    const gridExcluded = new Set(
      deps.gridProductIdsForDate ? await deps.gridProductIdsForDate(planYmd) : [],
    )

    // Single `now` for the whole plan so every slot weights recency against the
    // same instant (deterministic given a fixed rng in tests).
    const now = Date.now()

    for (const { slot_index, category_id } of toFill) {
      const scheduledAt = resolveScheduledAt(planDate, scheduledTimes[slot_index])

      const { product, fallbackUsed } = await chooseSlotProduct({
        inCategory: await deps.productSource({ category_id }),
        union: () => deps.productSource({}),
        excluded,
        gridExcluded,
        focusTag,
        weighting: policy.weighting,
        now,
      })

      if (product) {
        await this.createStorySlots({
          plan_id: planId,
          slot_index,
          scheduled_at: scheduledAt,
          category_id,
          product_id: product.id,
          product_snapshot: buildSnapshot(product),
          fallback_used: fallbackUsed,
          pick_attempt: 1,
        })
        excluded.add(product.id)
      } else {
        await this.createStorySlots({
          plan_id: planId,
          slot_index,
          scheduled_at: scheduledAt,
          category_id,
          product_id: null,
          product_snapshot: null,
          fallback_used: false,
          pick_attempt: 1,
        })
      }
    }

    if (plan.status === "draft") {
      await this.updateStoryPlans({ id: planId, status: "active" })
    }
  }

  async regeneratePlan(planId: string, deps: PickDeps): Promise<void> {
    const settings = await this.getSettings()
    const excluded = new Set(
      await this.getExcludedProductIds(settings.anti_repeat_days),
    )
    // Schedule-aware dedup: also exclude products already assigned to slots on
    // OTHER plans that haven't posted yet. Publication-log only covers products
    // that have actually shipped; without this, the daily cron at 18:00 MU can
    // assign a product to tomorrow that's still scheduled (e.g. 21:00) today.
    const scheduled = await this.listStorySlots({}, { take: 10000 })
    for (const s of scheduled) {
      if (s.plan_id === planId) continue
      if (s.product_id && !s.posted_at) excluded.add(s.product_id)
    }
    await this.pickProductsForPlan(planId, deps, excluded, policyFromSettings(settings))
  }

  async getStockAlerts(deps: {
    variantStockLookup: (productIds: string[]) => Promise<Map<string, number>>
    fromDate?: string  // ISO date inclusive, default today (Mauritius)
    toDate?: string    // ISO date inclusive, default fromDate + 7
  }): Promise<StockAlert[]> {
    const settings = await this.getSettings()
    const threshold = settings.stock_alert_threshold

    const from = deps.fromDate ?? todayIsoMauritius()
    const toFallback = new Date(`${from}T00:00:00Z`)
    toFallback.setUTCDate(toFallback.getUTCDate() + 7)
    const to = deps.toDate ?? toFallback.toISOString().slice(0, 10)

    const plans = await this.listStoryPlans(
      { plan_date: { $gte: from, $lte: to } },
      { take: 100 },
    )
    if (plans.length === 0) return []
    const planIds = plans.map((p) => p.id)
    const planById = new Map<string, { id: string; plan_date: string }>(
      plans.map((p) => {
        const pd = p.plan_date as unknown as string | Date
        return [
          p.id,
          {
            id: p.id,
            plan_date:
              typeof pd === "string"
                ? pd.slice(0, 10)
                : pd.toISOString().slice(0, 10),
          },
        ]
      }),
    )

    const slots = await this.listStorySlots(
      { plan_id: { $in: planIds }, posted_at: null } as any,
      { take: 1000 },
    )
    const populated = slots.filter(
      (s): s is typeof s & { product_id: string } => Boolean(s.product_id),
    )
    if (populated.length === 0) return []

    const productIds = Array.from(new Set(populated.map((s) => s.product_id)))
    const stocks = await deps.variantStockLookup(productIds)

    const alerts: StockAlert[] = []
    for (const s of populated) {
      const current = stocks.get(s.product_id) ?? 0
      if (current <= threshold) {
        const plan = planById.get(s.plan_id)!
        const snap = (s.product_snapshot ?? null) as { name?: string } | null
        alerts.push({
          slot_id: s.id,
          plan_id: s.plan_id,
          plan_date: plan.plan_date,
          slot_index: s.slot_index,
          scheduled_at:
            typeof s.scheduled_at === "string"
              ? s.scheduled_at
              : (s.scheduled_at as Date).toISOString(),
          product_id: s.product_id,
          product_name: snap?.name ?? "(unknown)",
          current_stock: current,
          threshold,
        })
      }
    }
    return alerts
  }

  /**
   * Appends a non-product "filler" slot to an existing plan and bumps
   * `total_slots`. Used by the weekly how-to-order rotation (see
   * `lib/stories-filler.ts`) so we can run an editorial / instructional
   * story without burning an anti-repeat product pick.
   *
   * The slot is created with `product_id=null`, `product_snapshot=null`, and
   * `metadata.forced_template_slug=<slug>`. The batch renderer detects the
   * forced slug and renders that template directly, bypassing the picker.
   */
  async addFillerSlot(input: {
    plan_id: string
    template_slug: string
    scheduled_at: Date
    category_id?: string
  }): Promise<{ slot_id: string; slot_index: number }> {
    const [plan] = await this.listStoryPlans({ id: input.plan_id })
    if (!plan) throw new Error(`Plan ${input.plan_id} not found`)

    const allSlots = await this.listStorySlots({ plan_id: input.plan_id })
    const nextIndex = allSlots.reduce((max, s) => Math.max(max, s.slot_index), -1) + 1

    const createdSlot = await this.createStorySlots({
      plan_id: input.plan_id,
      slot_index: nextIndex,
      scheduled_at: input.scheduled_at,
      category_id: input.category_id ?? "__filler__",
      product_id: null,
      product_snapshot: null,
      metadata: { forced_template_slug: input.template_slug },
      fallback_used: false,
      pick_attempt: 1,
    } as unknown as Parameters<this["createStorySlots"]>[0])
    const slot = (Array.isArray(createdSlot) ? createdSlot[0] : createdSlot) as {
      id: string
    }
    if (!slot) throw new Error("Failed to create filler slot")

    await this.updateStoryPlans({
      id: input.plan_id,
      total_slots: (plan.total_slots ?? 0) + 1,
    } as unknown as Parameters<this["updateStoryPlans"]>[0])

    return { slot_id: slot.id, slot_index: nextIndex }
  }

  async createBatchPlans(
    input: CreateBatchPlansInput,
    deps: PickDeps,
  ): Promise<StoryPlanDTO[]> {
    if (!Number.isInteger(input.days) || input.days < 1 || input.days > 31) {
      throw new Error("days must be an integer between 1 and 31")
    }
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.start_date)
    if (!m) throw new Error("start_date must be ISO YYYY-MM-DD")
    const year = Number(m[1])
    const month = Number(m[2])
    const day = Number(m[3])

    const dates: string[] = []
    for (let i = 0; i < input.days; i++) {
      // Date.UTC handles month overflow (e.g., Aug 31 + 1 day → Sep 1)
      const d = new Date(Date.UTC(year, month - 1, day + i))
      dates.push(d.toISOString().slice(0, 10))
    }

    // Medusa v2 list filters accept arrays as IN queries; cast through `any`
    // because the generated types only declare scalar/object filters.
    const existing = await this.listStoryPlans(
      { plan_date: { $in: dates } } as any,
    )
    const conflicts = (existing as Array<{ plan_date: string | Date }>).map((p) =>
      typeof p.plan_date === "string"
        ? p.plan_date.slice(0, 10)
        : p.plan_date.toISOString().slice(0, 10),
    )
    if (conflicts.length > 0) {
      throw new Error(`Plans already exist for: ${conflicts.join(", ")}`)
    }

    const settings = await this.getSettings()
    const excluded = new Set(await this.getExcludedProductIds(settings.anti_repeat_days))

    const policy = policyFromSettings(settings)
    const created: StoryPlanDTO[] = []
    for (const date of dates) {
      const plan = await this.createPlan({
        plan_date: date,
        category_distribution: input.category_distribution,
        scheduled_times: input.scheduled_times,
        notes: input.notes ?? null,
      })
      await this.pickProductsForPlan(plan.id, deps, excluded, policy)
      created.push(plan)
    }
    return created
  }
}

/** Maps persisted settings to the picker's weighting config, tolerating rows
 *  written before the collection_boost columns existed. */
function weightingFromSettings(settings: {
  collection_boost?: number | null
  collection_boost_days?: number | null
}): WeightingConfig {
  return {
    collection_boost:
      settings.collection_boost ?? DEFAULT_WEIGHTING.collection_boost,
    collection_boost_days:
      settings.collection_boost_days ?? DEFAULT_WEIGHTING.collection_boost_days,
  }
}

function policyFromSettings(settings: StorySettingsDTO): PickPolicy {
  return {
    weighting: weightingFromSettings(settings),
    focus_tag: settings.focus_tag ?? null,
    focus_until: settings.focus_until ?? null,
  }
}

function resolveScheduledAt(planDate: string | Date, time: string): Date {
  const date =
    typeof planDate === "string" ? planDate : planDate.toISOString().slice(0, 10)
  return new Date(`${date}T${time}:00+04:00`)
}

export default StoriesModuleService
