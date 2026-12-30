import {
  breakDateLong,
  isBreakStoryDay,
  shopBreakActive,
  shopBreakPickupResumesLabel,
  shopBreakPickupResumesOn,
  shopBreakPostageResumesLabel,
  shopBreakPostageResumesOn,
  shopBreakResumesLabel,
  shopBreakResumesOn,
} from "../shop-break"

// MU is UTC+4, so a MU calendar day starts at 20:00 UTC the day before.
const before = new Date("2026-12-31T07:59:00Z") // 11:59 MU
const noon31 = new Date("2026-12-31T08:00:00Z") // 12:00 MU
const lastMinute = new Date("2027-01-13T19:59:00Z") // 23:59 MU, 13 Jan
const resumed = new Date("2027-01-13T20:00:00Z") // 00:00 MU, 14 Jan

describe("shopBreakActive", () => {
  it("notice window: 31 Dec 12:00 to 13 Jan 23:59", () => {
    expect(shopBreakActive(before, {})).toBe(false)
    expect(shopBreakActive(noon31, {})).toBe(true)
    expect(shopBreakActive(lastMinute, {})).toBe(true)
    expect(shopBreakActive(resumed, {})).toBe(false)
  })

  it("ends early with SHOP_BREAK_RESUMES_ON and ignores a malformed one", () => {
    expect(
      shopBreakActive(new Date("2027-01-08T06:00:00Z"), { SHOP_BREAK_RESUMES_ON: "2027-01-08" }),
    ).toBe(false)
    for (const bad of ["14/01/2027", "soon", ""]) {
      expect(shopBreakResumesOn({ SHOP_BREAK_RESUMES_ON: bad })).toBe("2027-01-14")
    }
  })
})

describe("shopBreakPickupResumesOn", () => {
  it("pick-up resumes 13 Jan, never after delivery", () => {
    expect(shopBreakPickupResumesOn({})).toBe("2027-01-13")
    expect(shopBreakPickupResumesOn({ SHOP_BREAK_PICKUP_RESUMES_ON: "2027-01-11" })).toBe("2027-01-11")
    expect(shopBreakPickupResumesOn({ SHOP_BREAK_RESUMES_ON: "2027-01-08" })).toBe("2027-01-08")
  })
})

describe("shopBreakPostageResumesOn", () => {
  it("postage is posted 13 Jan, with pick-up (Rahvi, 31 Dec)", () => {
    expect(shopBreakPostageResumesOn({})).toBe("2027-01-13")
  })

  it("moves with SHOP_BREAK_POSTAGE_RESUMES_ON and ignores a malformed one", () => {
    expect(shopBreakPostageResumesOn({ SHOP_BREAK_POSTAGE_RESUMES_ON: "2027-01-11" })).toBe("2027-01-11")
    for (const bad of ["13/01/2027", "soon", ""]) {
      expect(shopBreakPostageResumesOn({ SHOP_BREAK_POSTAGE_RESUMES_ON: bad })).toBe("2027-01-13")
    }
  })

  it("is never later than delivery, so ending the break early moves it too", () => {
    expect(shopBreakPostageResumesOn({ SHOP_BREAK_RESUMES_ON: "2027-01-08" })).toBe("2027-01-08")
    expect(
      shopBreakPostageResumesOn({ SHOP_BREAK_POSTAGE_RESUMES_ON: "2027-01-20" }),
    ).toBe("2027-01-14")
  })

  it("does not move pick-up or delivery", () => {
    const env = { SHOP_BREAK_POSTAGE_RESUMES_ON: "2027-01-11" }
    expect(shopBreakPickupResumesOn(env)).toBe("2027-01-13")
    expect(shopBreakResumesOn(env)).toBe("2027-01-14")
  })
})

describe("a date that looks right but is not a real day", () => {
  // A typo in Coolify must fall back, never reach a customer or throw: the
  // labels are built for every order email, break or not.
  const impossible = ["2027-13-01", "2027-01-00", "2027-00-10", "2027-02-30"]

  it("falls back to the default for each of the three dates", () => {
    for (const bad of impossible) {
      expect(shopBreakResumesOn({ SHOP_BREAK_RESUMES_ON: bad })).toBe("2027-01-14")
      expect(shopBreakPickupResumesOn({ SHOP_BREAK_PICKUP_RESUMES_ON: bad })).toBe("2027-01-13")
      expect(shopBreakPostageResumesOn({ SHOP_BREAK_POSTAGE_RESUMES_ON: bad })).toBe("2027-01-13")
    }
  })

  it("still writes a label", () => {
    for (const bad of impossible) {
      expect(shopBreakResumesLabel({ SHOP_BREAK_RESUMES_ON: bad })).toBe("Thu 14 Jan")
      expect(shopBreakPostageResumesLabel({ SHOP_BREAK_POSTAGE_RESUMES_ON: bad })).toBe("Wed 13 Jan")
    }
  })
})

describe("isBreakStoryDay", () => {
  it("break story days: 31 Dec to 13 Jan", () => {
    expect(isBreakStoryDay("2026-12-30", {})).toBe(false)
    expect(isBreakStoryDay("2026-12-31", {})).toBe(true)
    expect(isBreakStoryDay("2027-01-13", {})).toBe(true)
    expect(isBreakStoryDay("2027-01-14", {})).toBe(false)
    expect(isBreakStoryDay("2027-01-08", { SHOP_BREAK_RESUMES_ON: "2027-01-08" })).toBe(false)
    expect(isBreakStoryDay("garbage", {})).toBe(false)
  })
})

describe("labels", () => {
  it("writes the dates the way customers read them", () => {
    expect(shopBreakResumesLabel({})).toBe("Thu 14 Jan")
    expect(shopBreakPickupResumesLabel({})).toBe("Wed 13 Jan")
    expect(shopBreakPostageResumesLabel({})).toBe("Wed 13 Jan")
    expect(shopBreakPostageResumesLabel({ SHOP_BREAK_POSTAGE_RESUMES_ON: "2027-01-11" })).toBe("Mon 11 Jan")
    expect(breakDateLong("2027-01-14")).toBe("Thursday 14 January")
    expect(breakDateLong("2027-01-13")).toBe("Wednesday 13 January")
  })
})
