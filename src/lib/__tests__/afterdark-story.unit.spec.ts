import {
  addAfterDarkSlot,
  afterDarkTelegramLine,
  chooseAfterDarkColour,
  countNeedsSwap,
  isAfterDarkSlot,
  resolveAfterDarkForDate,
  shouldSkipAfterDarkPublish,
  stockByColour,
} from "../afterdark-story"

const env = (from?: string, time?: string) => ({
  STORIES_AFTERDARK_FROM: from,
  STORIES_AFTERDARK_TIME: time,
})

describe("After Dark story schedule", () => {
  it("off without a valid FROM", () => {
    expect(resolveAfterDarkForDate("2026-12-16", env(undefined))).toBeNull()
    expect(resolveAfterDarkForDate("2026-12-16", env(""))).toBeNull()
    expect(resolveAfterDarkForDate("2026-12-16", env("16/12/2026"))).toBeNull()
  })

  it("every 2nd day from FROM", () => {
    expect(resolveAfterDarkForDate("2026-12-15", env("2026-12-16"))).toBeNull()
    expect(resolveAfterDarkForDate("2026-12-16", env("2026-12-16"))).toEqual({ scheduledTime: "21:30", turn: 0 })
    expect(resolveAfterDarkForDate("2026-12-17", env("2026-12-16"))).toBeNull()
    expect(resolveAfterDarkForDate("2026-12-18", env(" 2026-12-16 "))).toEqual({ scheduledTime: "21:30", turn: 1 })
    // 1 Jan is a holiday-break day now; 15 Jan is the next every-2nd day after it.
    expect(resolveAfterDarkForDate("2027-01-15", env("2026-12-16"))).toEqual({ scheduledTime: "21:30", turn: 15 })
  })

  it("time: valid HH:mm or the default", () => {
    expect(resolveAfterDarkForDate("2026-12-16", env("2026-12-16", "20:45"))!.scheduledTime).toBe("20:45")
    expect(resolveAfterDarkForDate("2026-12-16", env("2026-12-16", "25:00"))!.scheduledTime).toBe("21:30")
  })

  it("colours take turns and skip a sold-out one", () => {
    expect(chooseAfterDarkColour(0, { red: 3, black: 2 })).toBe("red")
    expect(chooseAfterDarkColour(1, { red: 3, black: 2 })).toBe("black")
    expect(chooseAfterDarkColour(0, { red: 0, black: 2 })).toBe("black")
    expect(chooseAfterDarkColour(1, { red: 4, black: 0 })).toBe("red")
    expect(chooseAfterDarkColour(0, { red: 0, black: 0 })).toBeNull()
  })

  it("stock by colour, any option spelling and case", () => {
    expect(
      stockByColour([
        { options: { color: "Red", size: "OS" }, inventory_quantity: 4 },
        { options: { colour: "BLACK" }, inventory_quantity: 2 },
        { options: { color: " red " }, inventory_quantity: 1 },
        { options: { color: "Pink" }, inventory_quantity: 9 },
      ]),
    ).toEqual({ red: 5, black: 2 })
    expect(stockByColour([])).toEqual({ red: 0, black: 0 })
  })

  it("recognises After Dark slots", () => {
    expect(isAfterDarkSlot({ forced_template_slug: "afterdark-dnd-red" })).toBe(true)
    expect(isAfterDarkSlot({ forced_template_slug: "how-to-order" })).toBe(false)
    expect(isAfterDarkSlot(null)).toBe(false)
  })
})

describe("After Dark slot in the plan", () => {
  it("adds the red set on FROM at 21:30 MU", async () => {
    const add = jest.fn(async () => ({ slot_id: "s1" }))
    const r = await addAfterDarkSlot({
      planId: "p",
      planDate: "2026-12-16",
      env: { STORIES_AFTERDARK_FROM: "2026-12-16" },
      readStock: async () => ({ red: 2, black: 1 }),
      addFillerSlot: add,
    })
    expect(r).toEqual({ status: "added", template_slug: "afterdark-dnd-red", slot_id: "s1", time: "21:30", colour: "red" })
    expect(add).toHaveBeenCalledWith({
      plan_id: "p",
      template_slug: "afterdark-dnd-red",
      scheduled_at: new Date("2026-12-16T21:30:00+04:00"),
    })
  })

  it("off day, switch off, sold out, product missing", async () => {
    const add = jest.fn()
    const base = { planId: "p", addFillerSlot: add, readStock: async () => ({ red: 1, black: 1 }) }
    expect(await addAfterDarkSlot({ ...base, planDate: "2026-12-17", env: { STORIES_AFTERDARK_FROM: "2026-12-16" } })).toEqual({ status: "off" })
    expect(await addAfterDarkSlot({ ...base, planDate: "2026-12-16", env: {} })).toEqual({ status: "off" })
    expect(
      await addAfterDarkSlot({ ...base, planDate: "2026-12-16", env: { STORIES_AFTERDARK_FROM: "2026-12-16" }, readStock: async () => ({ red: 0, black: 0 }) }),
    ).toEqual({ status: "sold_out" })
    expect(
      await addAfterDarkSlot({ ...base, planDate: "2026-12-16", env: { STORIES_AFTERDARK_FROM: "2026-12-16" }, readStock: async () => null }),
    ).toEqual({ status: "sold_out" })
    expect(add).not.toHaveBeenCalled()
  })

  it("filler slots never count as needing a swap", () => {
    expect(
      countNeedsSwap([
        { product_id: null, metadata: { forced_template_slug: "afterdark-dnd-red" } },
        { product_id: null, metadata: { forced_template_slug: "how-to-order" } },
        { product_id: null, metadata: {} },
        { product_id: "prod_1" },
      ]),
    ).toBe(1)
  })

  it("a planned After Dark slot publishes only if its day is still an After Dark day", () => {
    const ad = { forced_template_slug: "afterdark-dnd-black" }
    const at = new Date("2026-12-14T21:30:00+04:00")
    const from = (d: string) => ({ STORIES_AFTERDARK_FROM: d })
    // switched off
    expect(shouldSkipAfterDarkPublish(ad, at, from(""))).toBe(true)
    // unchanged, or moved by an even number of days into the past
    expect(shouldSkipAfterDarkPublish(ad, at, from("2026-12-14"))).toBe(false)
    expect(shouldSkipAfterDarkPublish(ad, at, from("2026-12-12"))).toBe(false)
    // moved to a later start, or by one day: this date is no longer a turn
    expect(shouldSkipAfterDarkPublish(ad, at, from("2026-12-20"))).toBe(true)
    expect(shouldSkipAfterDarkPublish(ad, at, from("2026-12-13"))).toBe(true)
    // the date is read in Mauritius time (00:30 MU on the 15th = the 14th in UTC)
    expect(
      shouldSkipAfterDarkPublish(ad, "2026-12-15T00:30:00+04:00", from("2026-12-15")),
    ).toBe(false)
    // an After Dark slot with no readable date never auto-posts
    expect(shouldSkipAfterDarkPublish(ad, "not a date", from("2026-12-14"))).toBe(true)
    // other slots are never touched
    expect(shouldSkipAfterDarkPublish({}, at, from(""))).toBe(false)
    expect(shouldSkipAfterDarkPublish({ forced_template_slug: "how-to-order" }, at, {})).toBe(false)
  })
})

describe("After Dark line in the Plan ready message", () => {
  it("added, sold out, off, failed", () => {
    expect(
      afterDarkTelegramLine({ status: "added", template_slug: "afterdark-dnd-red", slot_id: "s1", time: "21:30", colour: "red" }),
    ).toBe("🔒 After Dark story at 21:30 (red)")
    expect(afterDarkTelegramLine({ status: "sold_out" })).toBe("🔒 After Dark story skipped: IS2393 sold out")
    expect(afterDarkTelegramLine({ status: "off" })).toBeNull()
    expect(afterDarkTelegramLine({ status: "error", message: "db timeout" })).toBe(
      "⚠️ After Dark story not added: db timeout",
    )
  })
})

describe("holiday break (31 Dec – 13 Jan): no After Dark story", () => {
  const live = env("2026-12-14") // the FROM date set in prod

  it("skips break days and comes back on the next every-2nd day", () => {
    expect(resolveAfterDarkForDate("2026-12-30", live)).toEqual({ scheduledTime: "21:30", turn: 8 })
    expect(resolveAfterDarkForDate("2027-01-01", live)).toBeNull()
    expect(resolveAfterDarkForDate("2027-01-13", live)).toBeNull()
    expect(resolveAfterDarkForDate("2027-01-15", live)).toEqual({ scheduledTime: "21:30", turn: 16 })
  })

  it("a slot planned for a break day before the deploy is never posted", () => {
    const meta = { forced_template_slug: "afterdark-dnd-red" }
    expect(shouldSkipAfterDarkPublish(meta, "2027-01-01T21:30:00+04:00", live)).toBe(true)
    expect(shouldSkipAfterDarkPublish(meta, "2026-12-30T21:30:00+04:00", live)).toBe(false)
  })

  it("ending the break early brings After Dark back", () => {
    expect(resolveAfterDarkForDate("2027-01-09", { ...live, SHOP_BREAK_RESUMES_ON: "2027-01-08" })).toEqual({
      scheduledTime: "21:30",
      turn: 13,
    })
  })
})
