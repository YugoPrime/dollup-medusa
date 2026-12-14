import {
  SUNDAY_STORY_TEMPLATE,
  addSundayStorySlot,
  resolveSundayStoryForDate,
  shouldSkipSundayPublish,
  sundayTelegramLine,
} from "../sunday-story"

const on = (time?: string) => ({ WEBSITE_SUNDAY_FROM: "2026-12-20", STORIES_SUNDAY_TIME: time })

describe("Website Sunday story schedule", () => {
  it("Sunday 20 Dec at 09:00 by default", () => {
    expect(resolveSundayStoryForDate("2026-12-20", on())).toEqual({ scheduledTime: "09:00" })
    expect(resolveSundayStoryForDate("2026-12-27", on())).toEqual({ scheduledTime: "09:00" })
  })
  it("not on other days", () => {
    expect(resolveSundayStoryForDate("2026-12-19", on())).toBeNull()
    expect(resolveSundayStoryForDate("2026-12-21", on())).toBeNull()
  })
  it("not before the offer starts", () => {
    expect(resolveSundayStoryForDate("2026-12-13", on())).toBeNull()
  })
  it("off when the offer is off", () => {
    expect(resolveSundayStoryForDate("2026-12-20", { WEBSITE_SUNDAY_FROM: "" })).toBeNull()
    expect(resolveSundayStoryForDate("2026-12-20", {})).toBeNull()
  })
  it("STORIES_SUNDAY_TIME moves it; an invalid time falls back to 09:00", () => {
    expect(resolveSundayStoryForDate("2026-12-20", on("08:30"))).toEqual({ scheduledTime: "08:30" })
    expect(resolveSundayStoryForDate("2026-12-20", on("9am"))).toEqual({ scheduledTime: "09:00" })
  })
})

describe("addSundayStorySlot", () => {
  it("adds one website-sunday filler slot at 09:00 Mauritius time", async () => {
    const calls: unknown[] = []
    const res = await addSundayStorySlot({
      planId: "stplan_1",
      planDate: "2026-12-20",
      env: on(),
      addFillerSlot: async (input) => {
        calls.push(input)
        return { slot_id: "stslot_1" }
      },
    })
    expect(res).toEqual({ status: "added", slot_id: "stslot_1", time: "09:00" })
    expect(calls).toEqual([
      { plan_id: "stplan_1", template_slug: "website-sunday", scheduled_at: new Date("2026-12-20T09:00:00+04:00") },
    ])
  })
  it("does nothing on a Saturday", async () => {
    let called = false
    const res = await addSundayStorySlot({
      planId: "stplan_1",
      planDate: "2026-12-19",
      env: on(),
      addFillerSlot: async () => {
        called = true
        return { slot_id: "x" }
      },
    })
    expect(res).toEqual({ status: "off" })
    expect(called).toBe(false)
  })
})

describe("shouldSkipSundayPublish", () => {
  const meta = { forced_template_slug: SUNDAY_STORY_TEMPLATE }
  it("skips a planned Sunday story once the offer is switched off", () => {
    expect(shouldSkipSundayPublish(meta, {})).toBe(true)
  })
  it("posts it while the offer is on", () => {
    expect(shouldSkipSundayPublish(meta, on())).toBe(false)
  })
  it("never touches other slots", () => {
    expect(shouldSkipSundayPublish({ forced_template_slug: "how-to-order" }, {})).toBe(false)
    expect(shouldSkipSundayPublish(null, {})).toBe(false)
  })
})

describe("sundayTelegramLine", () => {
  it("says when the story is planned, says errors, and stays quiet otherwise", () => {
    expect(sundayTelegramLine({ status: "added", slot_id: "s", time: "09:00" })).toBe(
      "🛍️ Website Sunday story at 09:00",
    )
    expect(sundayTelegramLine({ status: "error", message: "boom" })).toBe("⚠️ Website Sunday story not added: boom")
    expect(sundayTelegramLine({ status: "off" })).toBeNull()
  })
})
