import {
  adjustmentUpserts,
  hasFractionalSundayDiscount,
  roundSundayAdjustments,
  toRoundItems,
  type RoundItem,
} from "../website-sunday-rounding"

const line = (id: string, subtotal: number, adjustments: RoundItem["adjustments"]): RoundItem => ({
  id,
  subtotal,
  adjustments,
})

describe("roundSundayAdjustments", () => {
  it("Rs 975 with 10% off: the discount becomes Rs 98, so she pays Rs 877", () => {
    const items = [line("li_1", 975, [{ id: "adj_1", code: "WEBSITE-SUNDAY", amount: 97.5 }])]
    expect(roundSundayAdjustments(items)).toEqual([{ id: "adj_1", item_id: "li_1", amount: 98 }])
  })

  it("rounds every line on its own: two Rs 325 lines become Rs 292 + Rs 292", () => {
    const items = [
      line("li_1", 325, [{ id: "adj_1", code: "WEBSITE-SUNDAY", amount: 32.5 }]),
      line("li_2", 325, [{ id: "adj_2", code: "WEBSITE-SUNDAY", amount: 32.5 }]),
    ]
    expect(roundSundayAdjustments(items)).toEqual([
      { id: "adj_1", item_id: "li_1", amount: 33 },
      { id: "adj_2", item_id: "li_2", amount: 33 },
    ])
  })

  it("leaves whole amounts alone", () => {
    const items = [line("li_1", 1000, [{ id: "adj_1", code: "WEBSITE-SUNDAY", amount: 100 }])]
    expect(roundSundayAdjustments(items)).toEqual([])
  })

  it("changes only the Sunday adjustment when another promotion is on the same line", () => {
    const items = [
      line("li_1", 975, [
        { id: "adj_door", code: "ADVENT-06", amount: 97.5 },
        { id: "adj_sun", code: "WEBSITE-SUNDAY", amount: 87.75 },
      ]),
    ]
    expect(roundSundayAdjustments(items)).toEqual([{ id: "adj_sun", item_id: "li_1", amount: 88 }])
  })

  it("rounds the tester copy too", () => {
    const items = [line("li_1", 975, [{ id: "adj_1", code: "WEBSITE-SUNDAY-TEST-1", amount: 97.5 }])]
    expect(roundSundayAdjustments(items)).toEqual([{ id: "adj_1", item_id: "li_1", amount: 98 }])
  })

  it("never takes the line's discounts above its subtotal", () => {
    const fits = [
      line("li_1", 100, [
        { id: "adj_o", code: "OTHER", amount: 90 },
        { id: "adj_s", code: "WEBSITE-SUNDAY", amount: 9.5 },
      ]),
    ]
    expect(roundSundayAdjustments(fits)).toEqual([{ id: "adj_s", item_id: "li_1", amount: 10 }])

    const noRoom = [
      line("li_1", 100, [
        { id: "adj_o", code: "OTHER", amount: 90.6 },
        { id: "adj_s", code: "WEBSITE-SUNDAY", amount: 9.2 },
      ]),
    ]
    expect(roundSundayAdjustments(noRoom)).toEqual([])
  })

  it("never touches uncoded adjustments (Doll Rewards redemptions)", () => {
    const items = [
      line("li_1", 975, [
        { id: "adj_loyalty", code: null, amount: 12.25 },
        { id: "adj_s", code: "WEBSITE-SUNDAY", amount: 97.5 },
      ]),
    ]
    expect(roundSundayAdjustments(items)).toEqual([{ id: "adj_s", item_id: "li_1", amount: 98 }])
  })

  it("ignores float noise (97.50000000001 is still 97.5 → 98; 98.0000000001 stays 98)", () => {
    expect(
      roundSundayAdjustments([line("li_1", 975, [{ id: "a", code: "WEBSITE-SUNDAY", amount: 97.50000000001 }])]),
    ).toEqual([{ id: "a", item_id: "li_1", amount: 98 }])
    expect(
      roundSundayAdjustments([line("li_1", 980, [{ id: "a", code: "WEBSITE-SUNDAY", amount: 98.0000000001 }])]),
    ).toEqual([])
  })
})

describe("hasFractionalSundayDiscount", () => {
  it("true when a Sunday adjustment still carries cents", () => {
    expect(
      hasFractionalSundayDiscount([line("li_1", 975, [{ id: "a", code: "WEBSITE-SUNDAY", amount: 97.5 }])]),
    ).toBe(true)
  })
  it("false once rounded, and false for other promotions' cents", () => {
    expect(
      hasFractionalSundayDiscount([
        line("li_1", 975, [
          { id: "a", code: "WEBSITE-SUNDAY", amount: 98 },
          { id: "b", code: "COMEBACK5", amount: 48.75 },
        ]),
      ]),
    ).toBe(false)
  })
})

describe("adjustmentUpserts (Medusa deletes every adjustment left out)", () => {
  it("passes every existing adjustment back by id, with the new amount only on the rounded ones", () => {
    const items: RoundItem[] = [
      line("li_1", 975, [
        { id: "adj_loyalty", code: null, amount: 12.25 },
        { id: "adj_s", code: "WEBSITE-SUNDAY", amount: 97.5 },
      ]),
      line("li_2", 500, [{ id: "adj_door", code: "ADVENT-06", amount: 100 }]),
    ]
    expect(adjustmentUpserts(items, roundSundayAdjustments(items))).toEqual([
      { id: "adj_loyalty", item_id: "li_1" },
      { id: "adj_s", item_id: "li_1", amount: 98 },
      { id: "adj_door", item_id: "li_2" },
    ])
  })
})

describe("toRoundItems (cart from the cart module, amounts as BigNumber-likes)", () => {
  it("reads unit_price × quantity and adjustment amounts through Number()", () => {
    const big = (n: number) => ({ valueOf: () => n })
    const cart = {
      items: [
        {
          id: "li_1",
          unit_price: big(325),
          quantity: big(2),
          adjustments: [{ id: "a", code: "WEBSITE-SUNDAY", amount: big(65) }],
        },
      ],
    }
    expect(toRoundItems(cart)).toEqual([
      { id: "li_1", subtotal: 650, adjustments: [{ id: "a", code: "WEBSITE-SUNDAY", amount: 65 }] },
    ])
  })
})
