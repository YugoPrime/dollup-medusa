import { render } from "@react-email/render"
import OrderPlacedEmail from "../templates/order-placed"

// Holiday break box (spec 2026-12-23-holiday-break-design.md): orders placed
// from 31 Dec 12:00 to 13 Jan 23:59 MU say when pick-up, postage and delivery
// restart. Postage is posted Wed 13 Jan, with pick-up (Rahvi, 31 Dec; spec
// 2026-12-31-new-year-thanks-free-postage-design.md).
const base = {
  storefrontUrl: "https://dollupboutique.com",
  customerFirstName: "Anna",
  displayId: 1400,
  shippingAddress: { address_1: "Royal Road", city: "Curepipe", phone: "5000 0000" },
  deliveryMethod: null,
  shippingMethodLabel: "Home delivery",
  items: [{ title: "Dress", quantity: 1, unit_price: 975 }],
  shippingTotal: 150,
  total: 1125,
} as unknown as Parameters<typeof OrderPlacedEmail>[0]

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

const inWindow = new Date("2027-01-02T06:00:00Z") // 2 Jan, 10:00 MU
const before = new Date("2026-12-31T07:59:00Z") // 31 Dec, 11:59 MU
const after = new Date("2027-01-13T20:00:00Z") // 14 Jan, 00:00 MU

describe("order placed email during the holiday break", () => {
  it("says when pick-up and delivery restart, with no September dates", async () => {
    const t = text(await render(<OrderPlacedEmail {...base} now={inWindow} />))
    expect(t).toMatch(/on a little break/)
    expect(t).toMatch(/Wednesday 13 January/)
    expect(t).toMatch(/Thursday 14 January/)
    expect(t).not.toMatch(/17 October/)
  })

  it("gives postage its own day: posted Wed 13 Jan, home delivery Thu 14 Jan", async () => {
    const t = text(await render(<OrderPlacedEmail {...base} now={inWindow} />))
    // (the renderer leaves a space between a value and the text after it)
    expect(t).toMatch(/Pick-up at Pereybere reopens Wednesday 13 January ?\./)
    // "from": an order placed on the 13th itself is not posted that day.
    expect(t).toMatch(/Postage orders are posted from Wednesday 13 January ?\./)
    expect(t).toMatch(/Home delivery restarts Thursday 14 January ?\./)
    expect(t).not.toMatch(/postage restart/)
    expect(t).toMatch(/Nothing is posted or delivered before then\./)
  })

  it("no break box before 31 Dec 12:00 or from 14 Jan", async () => {
    expect(text(await render(<OrderPlacedEmail {...base} now={before} />))).not.toMatch(/little break/)
    expect(text(await render(<OrderPlacedEmail {...base} now={after} />))).not.toMatch(/little break/)
  })

  it("the postage sentence follows the postage date, not the pick-up date", async () => {
    const saved = process.env.SHOP_BREAK_POSTAGE_RESUMES_ON
    process.env.SHOP_BREAK_POSTAGE_RESUMES_ON = "2027-01-11"
    try {
      const t = text(
        await render(<OrderPlacedEmail {...base} shippingMethodLabel="Registered Postage" now={inWindow} />),
      )
      expect(t).toMatch(/Postage orders are posted from Monday 11 January ?\./)
      expect(t).toMatch(/Pick-up at Pereybere reopens Wednesday 13 January ?\./)
      expect(t).toMatch(/back on Mon 11 Jan/)
    } finally {
      if (saved === undefined) delete process.env.SHOP_BREAK_POSTAGE_RESUMES_ON
      else process.env.SHOP_BREAK_POSTAGE_RESUMES_ON = saved
    }
  })

  it("postage orders are told tracking comes once the shop is back", async () => {
    const t = text(
      await render(<OrderPlacedEmail {...base} shippingMethodLabel="Registered Postage" now={inWindow} />),
    )
    expect(t).toMatch(/back on Wed 13 Jan/)
    expect(t).not.toMatch(/back on Thu 14 Jan/)
  })
})
