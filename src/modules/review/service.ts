import {
  InjectManager,
  MedusaContext,
  MedusaService,
} from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import type { EntityManager } from "@medusajs/framework/mikro-orm/knex"

import {
  LINK_DAYS,
  REVIEW_POINTS,
  newReviewToken,
  type ReviewKind,
} from "../../lib/review-rules"
import ReviewRequest from "./models/review-request"
import Review from "./models/review"
import ReviewPhoto from "./models/review-photo"

export type ReviewAskedVia = "whatsapp" | "copy" | "email"

export type ReviewRequestDTO = {
  id: string
  order_id: string
  token: string
  kind: ReviewKind
  expires_at: Date
  asked_at: Date | null
  asked_via: ReviewAskedVia | null
  reminded_at: Date | null
  skipped_at: Date | null
  used_at: Date | null
  created_at: Date
  updated_at: Date
}

export type ReviewDTO = {
  id: string
  order_id: string
  request_id: string
  customer_id: string
  words: string | null
  words_points: number
  consent_website: boolean
  consent_stories: boolean
  display_name: string
  points_taken_back: number
  created_at: Date
  updated_at: Date
}

export type ReviewPhotoStatus = "pending" | "approved" | "rejected"

export type ReviewPhotoDTO = {
  id: string
  review_id: string
  product_id: string
  product_title: string
  photo_key: string
  status: ReviewPhotoStatus
  points: number
  decided_at: Date | null
  created_at: Date
  updated_at: Date
}

/** Inside a transaction the caller's work is on `transactionManager`. */
function activeManager(sharedContext?: Context<EntityManager>): EntityManager {
  return (sharedContext!.transactionManager ?? sharedContext!.manager!) as EntityManager
}

const DAY_MS = 24 * 60 * 60 * 1000

class ReviewModuleService extends MedusaService({
  ReviewRequest,
  Review,
  ReviewPhoto,
}) {
  async getRequestByToken(token: string): Promise<ReviewRequestDTO | null> {
    const [row] = await this.listReviewRequests({ token }, { take: 1 })
    return (row as unknown as ReviewRequestDTO) ?? null
  }

  /** Same row (same token) on repeat calls. A lost insert race re-reads the winner. */
  async getOrCreateRequest(
    orderId: string,
    kind: ReviewKind,
    now: Date = new Date(),
  ): Promise<ReviewRequestDTO> {
    const find = async () => {
      const [row] = await this.listReviewRequests({ order_id: orderId }, { take: 1 })
      return (row as unknown as ReviewRequestDTO) ?? null
    }
    const existing = await find()
    if (existing) return existing
    try {
      const created = await this.createReviewRequests({
        order_id: orderId,
        token: newReviewToken(),
        kind,
        expires_at: new Date(now.getTime() + LINK_DAYS * DAY_MS),
      } as unknown as Parameters<this["createReviewRequests"]>[0])
      return created as unknown as ReviewRequestDTO
    } catch (err) {
      const raced = await find()
      if (raced) return raced
      throw err
    }
  }

  /** Sets asked_at/asked_via only if still unset. */
  async markAsked(id: string, via: ReviewAskedVia, now: Date = new Date()): Promise<void> {
    const [row] = await this.listReviewRequests({ id }, { take: 1 })
    if (!row) throw new Error(`Review request ${id} not found`)
    if (row.asked_at) return
    await this.updateReviewRequests({
      id,
      asked_at: now,
      asked_via: via,
    } as unknown as Parameters<this["updateReviewRequests"]>[0])
  }

  async markReminded(id: string, now: Date = new Date()): Promise<void> {
    await this.updateReviewRequests({
      id,
      reminded_at: now,
    } as unknown as Parameters<this["updateReviewRequests"]>[0])
  }

  async skipRequest(id: string, now: Date = new Date()): Promise<void> {
    await this.updateReviewRequests({
      id,
      skipped_at: now,
    } as unknown as Parameters<this["updateReviewRequests"]>[0])
  }

  /**
   * Atomic: one UPDATE ... WHERE used_at IS NULL RETURNING id. True only when
   * this call set used_at: the driver returns the RETURNING rows as an array,
   * so exactly one row means this caller won.
   */
  @InjectManager()
  async claimRequest(
    id: string,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<boolean> {
    const rows = await activeManager(sharedContext).execute(
      "update review_request set used_at = now(), updated_at = now() " +
        "where id = ? and used_at is null and deleted_at is null returning id",
      [id],
    )
    return Array.isArray(rows) && rows.length === 1
  }

  @InjectManager()
  async releaseRequest(
    id: string,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<void> {
    await activeManager(sharedContext).execute(
      "update review_request set used_at = null, updated_at = now() " +
        "where id = ? and deleted_at is null",
      [id],
    )
  }

  /**
   * Atomic: moves one photo out of `pending` (approved gets its 25 points on
   * the row). True only for the call that changed it, so two staff saving at
   * once, or a double click, credit or delete a photo once.
   */
  @InjectManager()
  async decidePhoto(
    photoId: string,
    status: "approved" | "rejected",
    now: Date = new Date(),
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<boolean> {
    const points = status === "approved" ? REVIEW_POINTS.photo : 0
    const rows = await activeManager(sharedContext).execute(
      "update review_photo set status = ?, points = ?, decided_at = ?, updated_at = now() " +
        "where id = ? and status = 'pending' and deleted_at is null returning id",
      [status, points, now, photoId],
    )
    return Array.isArray(rows) && rows.length === 1
  }

  /** Undo of decidePhoto after its credit or R2 delete failed: back to pending, only from `from`. */
  @InjectManager()
  async undoPhotoDecision(
    photoId: string,
    from: "approved" | "rejected",
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<boolean> {
    const rows = await activeManager(sharedContext).execute(
      "update review_photo set status = 'pending', points = 0, decided_at = null, updated_at = now() " +
        "where id = ? and status = ? and deleted_at is null returning id",
      [photoId, from],
    )
    return Array.isArray(rows) && rows.length === 1
  }

  /**
   * Optimistic guard for a take-back: adds `amount` to points_taken_back only
   * if it still equals `seen`. True only for the call that changed it.
   */
  @InjectManager()
  async claimTakeBack(
    reviewId: string,
    seen: number,
    amount: number,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<boolean> {
    const rows = await activeManager(sharedContext).execute(
      "update review set points_taken_back = points_taken_back + ?, updated_at = now() " +
        "where id = ? and points_taken_back = ? and deleted_at is null returning id",
      [amount, reviewId, seen],
    )
    return Array.isArray(rows) && rows.length === 1
  }

  /** Undo of claimTakeBack after the loyalty adjustment failed. */
  @InjectManager()
  async releaseTakeBack(
    reviewId: string,
    amount: number,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<void> {
    await activeManager(sharedContext).execute(
      "update review set points_taken_back = greatest(0, points_taken_back - ?), updated_at = now() " +
        "where id = ? and deleted_at is null",
      [amount, reviewId],
    )
  }
}

export default ReviewModuleService
