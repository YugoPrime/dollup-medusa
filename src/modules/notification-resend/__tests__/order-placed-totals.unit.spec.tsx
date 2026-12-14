import { render } from "@react-email/render"
import OrderPlacedEmail from "../templates/order-placed"

const base = {
  storefrontUrl: "https://dollupboutique.com",
  customerFirstName: "Anna",
  displayId: 1400,
  shippingAddress: { address_1: "Royal Road", city: "Curepipe", phone: "5000 0000" },
  deliveryMethod: null,
  shippingMethodLabel: "Home delivery",
} as unknown as Parameters<typeof OrderPlacedEmail>[0]

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

describe("order placed email totals", () => {
  it("shows the listed subtotal, the discount, delivery and total", async () => {
    const html = await render(
      <OrderPlacedEmail
        {...base}
        items={[{ title: "Dress", quantity: 1, unit_price: 975 }]}
        shippingTotal={150}
        total={1027}
      />,
    )
    const t = text(html)
    expect(t).toMatch(/Subtotal Rs 975/)
    expect(t).toMatch(/Discount -Rs 98/)
    expect(t).toMatch(/Delivery Rs 150/)
    expect(t).toMatch(/Total Rs 1,027/)
  })

  it("no discount row when nothing came off", async () => {
    const html = await render(
      <OrderPlacedEmail
        {...base}
        items={[{ title: "Dress", quantity: 1, unit_price: 975 }]}
        shippingTotal={0}
        total={975}
      />,
    )
    expect(text(html)).not.toMatch(/Discount/)
  })
})
