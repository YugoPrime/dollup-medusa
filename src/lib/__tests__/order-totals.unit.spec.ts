import { orderTotalsRows } from "../order-totals"

describe("orderTotalsRows (order email + success page rows add up)", () => {
  it("a Website Sunday order: Rs 975 dress, Rs 150 delivery, paid Rs 1,027", () => {
    expect(orderTotalsRows([{ unit_price: 975, quantity: 1 }], 150, 1027)).toEqual({
      subtotal: 975,
      discount: 98,
      shipping: 150,
      total: 1027,
    })
  })

  it("no discount → 0, and quantities count", () => {
    expect(orderTotalsRows([{ unit_price: 325, quantity: 2 }], 0, 650)).toEqual({
      subtotal: 650,
      discount: 0,
      shipping: 0,
      total: 650,
    })
  })

  it("rows always add up: subtotal − discount + shipping = total", () => {
    const r = orderTotalsRows(
      [
        { unit_price: 975, quantity: 1 },
        { unit_price: 325, quantity: 1 },
      ],
      0,
      1169,
    )
    expect(r.subtotal - r.discount + r.shipping).toBe(r.total)
    expect(r.discount).toBe(131)
  })

  it("never a negative discount (total above the listed sum)", () => {
    expect(orderTotalsRows([{ unit_price: 500, quantity: 1 }], 0, 520).discount).toBe(0)
  })
})
