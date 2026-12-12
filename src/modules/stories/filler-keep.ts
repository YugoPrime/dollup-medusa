import { hasForcedTemplate } from "../../lib/afterdark-story"

/**
 * Slots a plan regenerate deletes before re-picking: every unposted slot,
 * except forced-template filler slots (After Dark, weekly how-to-order).
 * Those carry no product and the regenerate walker would never re-add them.
 * Announcements keep the old behaviour: the :07 tick re-adds them.
 */
export function slotsToClearOnRegenerate<
  T extends { posted_at: unknown; category_id: string; metadata?: unknown },
>(slots: T[]): T[] {
  return slots.filter(
    (s) =>
      !s.posted_at &&
      !(s.category_id === "__filler__" && hasForcedTemplate(s.metadata)),
  )
}
