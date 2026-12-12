import {
  afterDarkEnabled,
  chooseAfterDarkColour,
  isAfterDarkSlot,
  resolveAfterDarkForDate,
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
    expect(afterDarkEnabled(env(""))).toBe(false)
    expect(afterDarkEnabled(env("2026-12-16"))).toBe(true)
  })

  it("every 2nd day from FROM", () => {
    expect(resolveAfterDarkForDate("2026-12-15", env("2026-12-16"))).toBeNull()
    expect(resolveAfterDarkForDate("2026-12-16", env("2026-12-16"))).toEqual({ scheduledTime: "21:30", turn: 0 })
    expect(resolveAfterDarkForDate("2026-12-17", env("2026-12-16"))).toBeNull()
    expect(resolveAfterDarkForDate("2026-12-18", env(" 2026-12-16 "))).toEqual({ scheduledTime: "21:30", turn: 1 })
    expect(resolveAfterDarkForDate("2027-01-01", env("2026-12-16"))).toEqual({ scheduledTime: "21:30", turn: 8 })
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
