import { Link, Section, Text } from "@react-email/components"
import * as React from "react"

import { formatRs, voucherDateLabel } from "../../../lib/gift-voucher"
import { BRAND, Button, EmailLayout, Heading, Paragraph, StatRow } from "./_layout"

const MCB_ACCOUNT_NUMBER = "000446948071"
const WHATSAPP_NUMBER = "+230 5941 6359"
const GOLD = "#D4B47A"

export type GiftVoucherEmailData = {
  storefrontUrl: string
  reference: string
  amountMur: number
  buyerName: string
  recipientName: string
  senderName: string
  message: string
  pageUrl: string
  /** Only on the paid email. */
  code?: string
  expiresAt?: string | Date | null
  shareUrl?: string
}

const small: React.CSSProperties = {
  color: BRAND.inkMuted,
  fontSize: "12px",
  letterSpacing: "0.14em",
  margin: 0,
  textTransform: "uppercase",
}

/** Straight after the request: how to pay. No code yet. */
export function GiftVoucherRequestedEmail(data: GiftVoucherEmailData) {
  const first = data.buyerName.split(" ")[0] || "there"
  return (
    <EmailLayout
      preview={`Pay ${formatRs(data.amountMur)} to get your gift voucher ${data.reference}`}
      storefrontUrl={data.storefrontUrl}
    >
      <Heading>Hi {first}, your gift voucher is almost ready</Heading>
      <Paragraph>
        {data.recipientName ? `It's for ${data.recipientName}. ` : ""}Pay by Juice or bank transfer, then send us the
        screenshot on WhatsApp ({WHATSAPP_NUMBER}) or by replying to this email. As soon as we see your payment, we
        email you the voucher.
      </Paragraph>
      <Section style={{ backgroundColor: BRAND.cream, borderRadius: "8px", padding: "16px" }}>
        <StatRow label="Account name" value="Doll Up Boutique Limited" />
        <StatRow label="MCB account" value={MCB_ACCOUNT_NUMBER} />
        <StatRow label="Reference" value={data.reference} />
        <StatRow label="Amount" value={formatRs(data.amountMur)} emphasized />
      </Section>
      <Section style={{ padding: "24px 0 8px 0" }}>
        <Button href={`${data.pageUrl}?buyer=1`}>See your voucher request</Button>
      </Section>
    </EmailLayout>
  )
}

/** The money is in: the voucher, ready to forward. */
export function GiftVoucherReadyEmail(data: GiftVoucherEmailData) {
  const first = data.buyerName.split(" ")[0] || "there"
  const expiry = data.expiresAt ? voucherDateLabel(data.expiresAt) : null
  return (
    <EmailLayout
      preview={`Your ${formatRs(data.amountMur)} gift voucher is ready to send`}
      storefrontUrl={data.storefrontUrl}
    >
      <Heading>Hi {first}, your gift voucher is ready</Heading>
      <Paragraph>
        Thank you, your payment is in. Send the voucher to {data.recipientName || "your friend"} on WhatsApp, or copy
        the link and share it any way you like.
      </Paragraph>
      <Section
        style={{
          backgroundColor: "#FBF1EC",
          border: `1px solid ${GOLD}`,
          borderRadius: "12px",
          margin: "8px 0 24px 0",
          padding: "28px 20px",
          textAlign: "center",
        }}
      >
        <Text style={small}>Gift voucher</Text>
        <Text
          style={{
            color: BRAND.ink,
            fontFamily: "Georgia, 'Times New Roman', serif",
            fontSize: "40px",
            lineHeight: "48px",
            margin: "6px 0 10px 0",
          }}
        >
          {formatRs(data.amountMur)}
        </Text>
        {data.recipientName ? (
          <Text style={{ color: BRAND.inkSoft, fontSize: "15px", margin: "0 0 4px 0" }}>
            For {data.recipientName}
            {data.senderName ? `, from ${data.senderName}` : ""}
          </Text>
        ) : null}
        {data.message ? (
          <Text
            style={{
              color: BRAND.inkSoft,
              fontFamily: "Georgia, 'Times New Roman', serif",
              fontSize: "15px",
              fontStyle: "italic",
              lineHeight: "22px",
              margin: "8px 0 0 0",
              whiteSpace: "pre-line",
            }}
          >
            {data.message}
          </Text>
        ) : null}
        <Text
          style={{
            borderTop: `1px solid ${GOLD}`,
            color: BRAND.ink,
            fontFamily: "Menlo, Consolas, monospace",
            fontSize: "17px",
            fontWeight: 700,
            letterSpacing: "0.06em",
            margin: "20px 0 0 0",
            paddingTop: "16px",
          }}
        >
          {data.code}
        </Text>
        {expiry ? (
          <Text style={{ color: BRAND.inkMuted, fontSize: "13px", margin: "6px 0 0 0" }}>Valid until {expiry}</Text>
        ) : null}
      </Section>
      <Button href={data.shareUrl ?? data.pageUrl}>Send it on WhatsApp</Button>
      <Text style={{ color: BRAND.inkSoft, fontSize: "14px", lineHeight: "22px", margin: "20px 0", textAlign: "center" }}>
        Or share this link:{" "}
        <Link href={data.pageUrl} style={{ color: BRAND.ink, wordBreak: "break-all" }}>
          {data.pageUrl}
        </Link>
      </Text>
      <Paragraph>
        It works on dollupboutique.com and in our DMs, in one go or over several orders. Keep the code private: whoever
        has it can spend it.
      </Paragraph>
    </EmailLayout>
  )
}
