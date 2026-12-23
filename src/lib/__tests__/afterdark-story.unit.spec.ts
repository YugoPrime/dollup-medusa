import {
  AFTERDARK_HANDLES,
  AFTERDARK_STORIES,
  addAfterDarkSlot,
  afterDarkStoryKeys,
  afterDarkTelegramLine,
  chooseAfterDarkStory,
  countNeedsSwap,
  isAfterDarkSlot,
  resolveAfterDarkForDate,
  shouldSkipAfterDarkPublish,
  stockOfProduct,
  type AfterDarkStock,
} from "../afterdark-story"

const env = (from?: string, time?: string) => ({
  STORIES_AFTERDARK_FROM: from,
  STORIES_AFTERDARK_TIME: time,
})

/** Everything in stock, as the shop was on 23 Dec 2026. */
const FULL: AfterDarkStock = {
  is2393: { total: 9, colours: { red: 6, black: 3 } },
  is2554: { total: 84, colours: { black: 18, pink: 25, purple: 24, red: 17 } },
  is2415: { total: 3, colours: {} },
  is2414: { total: 10, colours: {} },
  is2260: { total: 13, colours: {} },
  is1966: { total: 4, colours: {} },
  is2546: { total: 16, colours: { bedroom: 5, "50": 6, "drunk desires": 5 } },
  is2539: { total: 7, colours: {} },
}
/** FULL with some products changed (or dropped, with `undefined`). */
const stockWith = (changes: Record<string, AfterDarkStock[string] | undefined>): AfterDarkStock => {
  const stock: AfterDarkStock = { ...FULL }
  for (const [handle, value] of Object.entries(changes)) {
    if (value) stock[handle] = value
    else delete stock[handle]
  }
  return stock
}
const pickOf = (turn: number, stock: AfterDarkStock, keys?: Parameters<typeof chooseAfterDarkStory>[2]) => {
  const pick = chooseAfterDarkStory(turn, stock, keys)
  return pick ? pick.template : null
}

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

  it("stock of a product: total and per colour, any option spelling and case", () => {
    expect(
      stockOfProduct([
        { options: { color: "Red", size: "OS" }, inventory_quantity: 4 },
        { options: { colour: "BLACK" }, inventory_quantity: 2 },
        { options: { color: " red " }, inventory_quantity: 1 },
        { options: { color: "Drunk Desires" }, inventory_quantity: 9 },
        { options: { size: "OS" }, inventory_quantity: 3 },
        { options: { color: "Pink" }, inventory_quantity: -2 },
      ]),
    ).toEqual({ total: 19, colours: { red: 5, black: 2, "drunk desires": 9, pink: 0 } })
    expect(stockOfProduct([])).toEqual({ total: 0, colours: {} })
  })

  it("recognises After Dark slots, every story's templates included", () => {
    expect(isAfterDarkSlot({ forced_template_slug: "afterdark-dnd-red" })).toBe(true)
    expect(isAfterDarkSlot({ forced_template_slug: "how-to-order" })).toBe(false)
    expect(isAfterDarkSlot(null)).toBe(false)
    for (const story of AFTERDARK_STORIES) {
      for (const variant of story.variants) {
        expect(isAfterDarkSlot({ forced_template_slug: variant.template })).toBe(true)
      }
    }
  })
})

describe("After Dark story rotation", () => {
  it("five stories take turns, and each story's looks take turns per round", () => {
    expect([0, 1, 2, 3, 4].map((turn) => pickOf(turn, FULL))).toEqual([
      "afterdark-dnd-red",
      "afterdark-cuffs-black",
      "afterdark-makeup-lipstick",
      "afterdark-games-ticket-a",
      "afterdark-phone-chat",
    ])
    // round 2: the door and the cuffs move to their next colour, the others stay
    expect([5, 6, 7, 8, 9].map((turn) => pickOf(turn, FULL))).toEqual([
      "afterdark-dnd-black",
      "afterdark-cuffs-pink",
      "afterdark-makeup-lipstick",
      "afterdark-games-ticket-a",
      "afterdark-phone-chat",
    ])
    expect([10, 11, 16, 21].map((turn) => pickOf(turn, FULL))).toEqual([
      "afterdark-dnd-red",
      "afterdark-cuffs-purple",
      "afterdark-cuffs-red",
      "afterdark-cuffs-black",
    ])
    expect(chooseAfterDarkStory(6, FULL)).toEqual({
      story: "cuffs",
      label: "pink",
      template: "afterdark-cuffs-pink",
      soldOut: [],
    })
  })

  it("the live schedule: FROM 14 Dec, cuffs first on 26 Dec", () => {
    const from = { STORIES_AFTERDARK_FROM: "2026-12-14" }
    const on = (date: string) => pickOf(resolveAfterDarkForDate(date, from)!.turn, FULL)
    expect(on("2026-12-24")).toBe("afterdark-dnd-black")
    expect(on("2026-12-26")).toBe("afterdark-cuffs-pink")
    expect(on("2026-12-28")).toBe("afterdark-makeup-lipstick")
    expect(on("2026-12-30")).toBe("afterdark-games-ticket-a")
    // 31 Dec – 13 Jan is the holiday break: no After Dark story. The turn
    // count keeps running by date, so the rotation resumes where it would
    // have been, and the phone story first posts on 21 Jan.
    expect(resolveAfterDarkForDate("2027-01-01", from)).toBeNull()
    expect(resolveAfterDarkForDate("2027-01-03", from)).toBeNull()
    expect(on("2027-01-15")).toBe("afterdark-cuffs-red")
    expect(on("2027-01-17")).toBe("afterdark-makeup-lipstick")
    expect(on("2027-01-19")).toBe("afterdark-games-ticket-a")
    expect(on("2027-01-21")).toBe("afterdark-phone-chat")
    expect(on("2027-01-23")).toBe("afterdark-dnd-red")
  })

  it("door: a sold-out colour is skipped", () => {
    expect(pickOf(0, stockWith({ is2393: { total: 2, colours: { red: 0, black: 2 } } }))).toBe("afterdark-dnd-black")
    expect(pickOf(5, stockWith({ is2393: { total: 4, colours: { red: 4, black: 0 } } }))).toBe("afterdark-dnd-red")
  })

  it("a story with nothing to show leaves the rotation; the others close ranks", () => {
    const noDoor = stockWith({ is2393: { total: 0, colours: { red: 0, black: 0 } } })
    expect([0, 1, 2, 3, 4].map((turn) => pickOf(turn, noDoor))).toEqual([
      "afterdark-cuffs-black",
      "afterdark-makeup-lipstick",
      "afterdark-games-ticket-a",
      "afterdark-phone-chat",
      "afterdark-cuffs-pink",
    ])
    expect(chooseAfterDarkStory(0, noDoor)!.soldOut).toEqual(["door"])
    // an unpublished or missing product counts as sold out
    expect(chooseAfterDarkStory(0, stockWith({ is2393: undefined }))!.soldOut).toEqual(["door"])
  })

  it("cuffs say '4 colours in stock': one colour gone and the story is out", () => {
    const noPink = stockWith({ is2554: { total: 59, colours: { black: 18, pink: 0, purple: 24, red: 17 } } })
    expect(chooseAfterDarkStory(1, noPink)).toEqual({
      story: "makeup",
      label: "lipstick",
      template: "afterdark-makeup-lipstick",
      soldOut: ["cuffs"],
    })
  })

  it("makeup: the lipstick while it lasts, then the bullet", () => {
    expect(pickOf(2, stockWith({ is2415: { total: 0, colours: {} } }))).toBe("afterdark-makeup-bullet")
    const none = stockWith({ is2415: { total: 0, colours: {} }, is2414: undefined })
    expect(chooseAfterDarkStory(2, none)!.soldOut).toEqual(["makeup"])
  })

  it("games: the second ticket when the first one's right box is gone", () => {
    expect(pickOf(3, stockWith({ is1966: { total: 0, colours: {} } }))).toBe("afterdark-games-ticket-b")
    // the other colours of IS2546 do not count, only Drunk Desires is on the ticket
    const noDesires = stockWith({
      is1966: undefined,
      is2546: { total: 11, colours: { bedroom: 5, "50": 6, "drunk desires": 0 } },
    })
    expect(chooseAfterDarkStory(3, noDesires)!.soldOut).toEqual(["games"])
    // both tickets show the left box
    expect(chooseAfterDarkStory(3, stockWith({ is2260: { total: 0, colours: {} } }))!.soldOut).toEqual(["games"])
  })

  it("phone: any app toy in stock is enough", () => {
    const other = stockWith({ is2539: undefined, is2557: { total: 1, colours: {} } })
    expect(pickOf(4, other)).toBe("afterdark-phone-chat")
    expect(chooseAfterDarkStory(4, stockWith({ is2539: undefined }))!.soldOut).toEqual(["phone"])
  })

  it("nothing in stock: no story", () => {
    expect(chooseAfterDarkStory(0, {})).toBeNull()
  })

  it("STORIES_AFTERDARK_STORIES keeps only the stories named; door alone is the old rule", () => {
    expect(afterDarkStoryKeys({})).toEqual(["door", "cuffs", "makeup", "games", "phone"])
    expect(afterDarkStoryKeys({ STORIES_AFTERDARK_STORIES: " Phone, door ,nope" })).toEqual(["door", "phone"])
    expect(afterDarkStoryKeys({ STORIES_AFTERDARK_STORIES: "nope" })).toEqual(["door", "cuffs", "makeup", "games", "phone"])
    expect([0, 1, 2, 3].map((turn) => pickOf(turn, FULL, ["door"]))).toEqual([
      "afterdark-dnd-red",
      "afterdark-dnd-black",
      "afterdark-dnd-red",
      "afterdark-dnd-black",
    ])
    expect(chooseAfterDarkStory(0, stockWith({ is2393: undefined }), ["door"])).toBeNull()
  })

  it("reads 13 products, never IS2574", () => {
    expect([...AFTERDARK_HANDLES].sort()).toEqual([
      "is1966",
      "is2260",
      "is2393",
      "is2414",
      "is2415",
      "is2533",
      "is2539",
      "is2540",
      "is2541",
      "is2546",
      "is2554",
      "is2556",
      "is2557",
    ])
  })
})

describe("After Dark slot in the plan", () => {
  it("adds the red door on FROM at 21:30 MU", async () => {
    const add = jest.fn(async () => ({ slot_id: "s1" }))
    const r = await addAfterDarkSlot({
      planId: "p",
      planDate: "2026-12-16",
      env: { STORIES_AFTERDARK_FROM: "2026-12-16" },
      readStock: async () => FULL,
      addFillerSlot: add,
    })
    expect(r).toEqual({
      status: "added",
      template_slug: "afterdark-dnd-red",
      slot_id: "s1",
      time: "21:30",
      story: "door",
      label: "red",
      sold_out: [],
    })
    expect(add).toHaveBeenCalledWith({
      plan_id: "p",
      template_slug: "afterdark-dnd-red",
      scheduled_at: new Date("2026-12-16T21:30:00+04:00"),
    })
  })

  it("adds the next story two days later, and says which stories are sold out", async () => {
    const add = jest.fn(async () => ({ slot_id: "s2" }))
    const r = await addAfterDarkSlot({
      planId: "p",
      planDate: "2026-12-18",
      env: { STORIES_AFTERDARK_FROM: "2026-12-16", STORIES_AFTERDARK_TIME: "20:45" },
      readStock: async () => stockWith({ is2415: undefined, is2414: undefined }),
      addFillerSlot: add,
    })
    expect(r).toEqual({
      status: "added",
      template_slug: "afterdark-cuffs-black",
      slot_id: "s2",
      time: "20:45",
      story: "cuffs",
      label: "black",
      sold_out: ["makeup"],
    })
    expect(add).toHaveBeenCalledWith({
      plan_id: "p",
      template_slug: "afterdark-cuffs-black",
      scheduled_at: new Date("2026-12-18T20:45:00+04:00"),
    })
  })

  it("STORIES_AFTERDARK_STORIES narrows the rotation", async () => {
    const add = jest.fn(async () => ({ slot_id: "s3" }))
    const r = await addAfterDarkSlot({
      planId: "p",
      planDate: "2026-12-18",
      env: { STORIES_AFTERDARK_FROM: "2026-12-16", STORIES_AFTERDARK_STORIES: "door" },
      readStock: async () => FULL,
      addFillerSlot: add,
    })
    expect(r).toMatchObject({ status: "added", template_slug: "afterdark-dnd-black", story: "door" })
  })

  it("off day, switch off, everything sold out", async () => {
    const add = jest.fn()
    const base = { planId: "p", addFillerSlot: add, readStock: async () => FULL }
    expect(await addAfterDarkSlot({ ...base, planDate: "2026-12-17", env: { STORIES_AFTERDARK_FROM: "2026-12-16" } })).toEqual({ status: "off" })
    expect(await addAfterDarkSlot({ ...base, planDate: "2026-12-16", env: {} })).toEqual({ status: "off" })
    expect(
      await addAfterDarkSlot({ ...base, planDate: "2026-12-16", env: { STORIES_AFTERDARK_FROM: "2026-12-16" }, readStock: async () => ({}) }),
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
    const added = { status: "added" as const, slot_id: "s1", time: "21:30" }
    expect(
      afterDarkTelegramLine({ ...added, template_slug: "afterdark-cuffs-pink", story: "cuffs", label: "pink", sold_out: [] }),
    ).toBe("🔒 After Dark story at 21:30 (cuffs, pink)")
    expect(
      afterDarkTelegramLine({ ...added, template_slug: "afterdark-phone-chat", story: "phone", label: "", sold_out: [] }),
    ).toBe("🔒 After Dark story at 21:30 (phone)")
    expect(
      afterDarkTelegramLine({ ...added, template_slug: "afterdark-dnd-red", story: "door", label: "red", sold_out: ["cuffs", "games"] }),
    ).toBe("🔒 After Dark story at 21:30 (door, red) · no stock for: cuffs, games")
    expect(afterDarkTelegramLine({ status: "sold_out" })).toBe("🔒 After Dark story skipped: no stock for any story")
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
