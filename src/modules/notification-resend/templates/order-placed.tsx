import { Img, Section, Text } from "@react-email/components"
import * as React from "react"

import {
  BRAND,
  EmailLayout,
  Heading,
  Paragraph,
  StatRow,
  formatMur,
} from "./_layout"
import { orderTotalsRows } from "../../../lib/order-totals"
import {
  breakDateLong,
  shopBreakActive,
  shopBreakPickupResumesOn,
  shopBreakPostageResumesLabel,
  shopBreakPostageResumesOn,
  shopBreakResumesOn,
} from "../../../lib/shop-break"

export type OrderPlacedEmailData = {
  storefrontUrl: string
  customerFirstName: string
  displayId: string | number
  items: Array<{
    title: string
    quantity: number
    unit_price: number
    thumbnail?: string | null
  }>
  shippingTotal: number
  total: number
  /** Paid with a gift voucher: comes off what is left to pay, not off the total. */
  giftVoucherMur?: number
  shippingAddress: {
    address_1?: string | null
    city?: string | null
    phone?: string | null
  }
  deliveryMethod?: string | null
  // Raw label from cart metadata (e.g. "Express Postage", "Rodrigues Postage")
  // so the email shows exactly what the customer picked, not the flattened
  // 3-bucket version used elsewhere.
  shippingMethodLabel?: string | null
  deliveryDate?: string | null
  /** When the order was placed, for the holiday-break box. Defaults to the send time. */
  now?: Date
}

const fallbackDeliveryLabel: Record<string, string> = {
  home_delivery: "Home / Office Delivery",
  post_office: "Postage",
  pickup: "Pick up in Pereybere",
}

function displayDeliveryLabel(
  shippingMethodLabel: string | null | undefined,
  deliveryMethod: string | null | undefined,
): string {
  if (shippingMethodLabel) {
    // Keep the location explicit for pickup; pass everything else through.
    if (shippingMethodLabel === "Pick Up") return "Pick up in Pereybere"
    if (shippingMethodLabel === "Home Delivery") return "Home / Office Delivery"
    return shippingMethodLabel
  }
  if (deliveryMethod && fallbackDeliveryLabel[deliveryMethod]) {
    return fallbackDeliveryLabel[deliveryMethod]
  }
  return "To be confirmed"
}

function isPickupMethod(
  shippingMethodLabel: string | null | undefined,
  deliveryMethod: string | null | undefined,
): boolean {
  if (shippingMethodLabel === "Pick Up") return true
  return deliveryMethod === "pickup"
}

function isPostageMethod(
  shippingMethodLabel: string | null | undefined,
  deliveryMethod: string | null | undefined,
): boolean {
  if (shippingMethodLabel) {
    return shippingMethodLabel.toLowerCase().includes("postage")
  }
  return deliveryMethod === "post_office"
}

export default function OrderPlacedEmail(data: OrderPlacedEmailData) {
  const {
    storefrontUrl,
    customerFirstName,
    displayId,
    items,
    shippingTotal,
    total,
    shippingAddress,
    deliveryMethod,
    shippingMethodLabel,
  } = data
  // Listed subtotal, then what promotions / rewards took off, so the rows add
  // up to the total (Website Sunday spec 2026-12-14 §5).
  const rows = orderTotalsRows(items, shippingTotal, total)
  const giftVoucher = Math.min(data.giftVoucherMur ?? 0, total)
  const toPay = total - giftVoucher
  const methodLabel = displayDeliveryLabel(shippingMethodLabel, deliveryMethod)
  const isPickup = isPickupMethod(shippingMethodLabel, deliveryMethod)
  const isPostage = isPostageMethod(shippingMethodLabel, deliveryMethod)
  // Holiday break (31 Dec 12:00 – 13 Jan): the copy below promises movement
  // ("ready for the next step", "tracking shortly") that isn't happening yet,
  // so say so up front, with the three restart dates (postage is posted with
  // pick-up, a day before home delivery).
  const onBreak = shopBreakActive(data.now ?? new Date())
  const postageResumesLabel = shopBreakPostageResumesLabel()
  const pickupResumesLong = breakDateLong(shopBreakPickupResumesOn())
  const postageResumesLong = breakDateLong(shopBreakPostageResumesOn())
  const deliveryResumesLong = breakDateLong(shopBreakResumesOn())

  return (
    <EmailLayout
      preview={`Order #${displayId} confirmed — thank you!`}
      storefrontUrl={storefrontUrl}
    >
      <Heading>Hi {customerFirstName || "there"} — order received</Heading>
      <Paragraph>
        Thanks for shopping with Doll Up Boutique.{" "}
        {onBreak
          ? "Your order is confirmed and your pieces are set aside."
          : "We're preparing your order now and will update you as soon as it's ready for the next step."}
      </Paragraph>

      {onBreak ? (
        <Section
          style={{
            backgroundColor: "#F6EBDD",
            border: "1px solid #D4B47A",
            borderRadius: "8px",
            padding: "16px",
            margin: "16px 0 0 0",
          }}
        >
          <Text
            style={{
              color: BRAND.ink,
              fontSize: "15px",
              fontWeight: 700,
              lineHeight: "22px",
              margin: "0 0 6px 0",
            }}
          >
            We&apos;re on a little break: your pieces are set aside
          </Text>
          <Text
            style={{
              color: BRAND.ink,
              fontSize: "14px",
              lineHeight: "22px",
              margin: 0,
            }}
          >
            Pick-up at Pereybere reopens {pickupResumesLong}. Postage orders
            are posted from {postageResumesLong}. Home delivery restarts{" "}
            {deliveryResumesLong}. Nothing is posted or delivered before then.
            We&apos;ll be in touch as soon as yours is on its way. Thank you
            for waiting.
          </Text>
        </Section>
      ) : null}

      <Text
        style={{
          color: BRAND.inkMuted,
          fontSize: "12px",
          fontWeight: 700,
          letterSpacing: "0.14em",
          margin: "24px 0 8px 0",
          textTransform: "uppercase",
        }}
      >
        Order #{displayId}
      </Text>

      <Section
        style={{
          backgroundColor: BRAND.cream,
          borderRadius: "8px",
          padding: "16px",
        }}
      >
        {items.map((item, i) => (
          <table
            key={i}
            width="100%"
            style={{
              borderCollapse: "collapse",
              marginBottom: i === items.length - 1 ? 0 : "12px",
            }}
          >
            <tbody>
              <tr>
                {item.thumbnail ? (
                  <td width="64" style={{ paddingRight: "12px" }}>
                    <Img
                      src={item.thumbnail}
                      alt={item.title}
                      width="64"
                      height="64"
                      style={{ borderRadius: "6px", objectFit: "cover" }}
                    />
                  </td>
                ) : null}
                <td>
                  <Text
                    style={{
                      color: BRAND.ink,
                      fontSize: "14px",
                      fontWeight: 600,
                      margin: 0,
                    }}
                  >
                    {item.title}
                  </Text>
                  <Text
                    style={{
                      color: BRAND.inkMuted,
                      fontSize: "12px",
                      margin: "2px 0 0 0",
                    }}
                  >
                    Qty: {item.quantity}
                  </Text>
                </td>
                <td
                  align="right"
                  style={{
                    color: BRAND.ink,
                    fontSize: "14px",
                    fontWeight: 500,
                    whiteSpace: "nowrap",
                  }}
                >
                  {formatMur(item.unit_price * item.quantity)}
                </td>
              </tr>
            </tbody>
          </table>
        ))}
      </Section>

      <Section style={{ padding: "16px 0 0 0" }}>
        <StatRow label="Subtotal" value={formatMur(rows.subtotal)} />
        {rows.discount > 0 ? (
          <StatRow label="Discount" value={`-${formatMur(rows.discount)}`} />
        ) : null}
        <StatRow
          label="Delivery"
          value={shippingTotal > 0 ? formatMur(shippingTotal) : "Free"}
        />
        <StatRow label="Total" value={formatMur(total)} emphasized />
        {giftVoucher > 0 ? (
          <>
            <StatRow label="Gift voucher" value={`-${formatMur(giftVoucher)}`} />
            <StatRow label="Left to pay" value={formatMur(toPay)} emphasized />
          </>
        ) : null}
      </Section>

      <Section style={{ padding: "20px 0 0 0" }}>
        <Text
          style={{
            color: BRAND.inkMuted,
            fontSize: "12px",
            fontWeight: 700,
            letterSpacing: "0.14em",
            margin: "0 0 6px 0",
            textTransform: "uppercase",
          }}
        >
          Delivery Method
        </Text>
        <Text
          style={{
            color: BRAND.ink,
            fontSize: "14px",
            fontWeight: 600,
            lineHeight: "22px",
            margin: 0,
          }}
        >
          {methodLabel}
        </Text>
        {!isPickup && shippingAddress.address_1 ? (
          <Text
            style={{
              color: BRAND.inkSoft,
              fontSize: "14px",
              lineHeight: "22px",
              margin: "2px 0 0 0",
            }}
          >
            {shippingAddress.address_1}
            {shippingAddress.city ? `, ${shippingAddress.city}` : ""}
          </Text>
        ) : null}
      </Section>

      {isPostage && toPay > 0 ? (
        <Section
          style={{
            backgroundColor: BRAND.blush,
            borderRadius: "8px",
            padding: "16px",
            margin: "16px 0 0 0",
          }}
        >
          <Text
            style={{
              color: BRAND.inkMuted,
              fontSize: "12px",
              fontWeight: 700,
              letterSpacing: "0.14em",
              margin: "0 0 8px 0",
              textTransform: "uppercase",
            }}
          >
            Payment
          </Text>
          <Text
            style={{
              color: BRAND.ink,
              fontSize: "14px",
              lineHeight: "22px",
              margin: "0 0 10px 0",
            }}
          >
            Your order will be processed only once payment is received. If
            you've already paid,{" "}
            {onBreak
              ? `you'll get an update with tracking once we're back on ${postageResumesLabel}.`
              : "you'll get an update with tracking shortly."}
          </Text>
          <Text
            style={{
              color: BRAND.ink,
              fontSize: "14px",
              lineHeight: "22px",
              margin: 0,
            }}
          >
            Otherwise, please transfer to our MCB account{" "}
            <strong>000446948071</strong> and send a screenshot by replying
            to this email or via WhatsApp <strong>+230 5941 6359</strong>.
          </Text>
        </Section>
      ) : null}

      <Paragraph>
        Need anything? Just reply to this email — we read every message.
      </Paragraph>
    </EmailLayout>
  )
}
