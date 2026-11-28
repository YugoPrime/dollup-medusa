import { Img, Section, Text } from "@react-email/components"
import * as React from "react"

import {
  pointsLine,
  type ReviewRequestEmailData,
} from "../../../lib/review-email-copy"
import { BlackButton, Callout, Eyebrow, GoldLine } from "./_review-parts"
import { BRAND, EmailLayout, Heading, Paragraph } from "./_layout"

export type { ReviewRequestEmailData }

const serif = "Georgia, 'Times New Roman', serif"

const small: React.CSSProperties = {
  color: BRAND.inkMuted,
  fontSize: "12px",
  lineHeight: "18px",
  textAlign: "center",
  margin: "0 0 12px 0",
}

/** Draft copy, in the voice of the /photo, /words and /private scripts. The owner signs it off. */
function intro(kind: ReviewRequestEmailData["kind"], displayId: number): string {
  if (kind === "private") {
    return "Just checking on your last order: is everything OK? A few words on the quality and a score out of 5 are all we need. Your reply stays private: your name is never shown with it."
  }
  if (kind === "words") {
    return `Your order #${displayId} arrived a few days ago: are you happy with it? Tell us in a few words how the size and the fabric feel, with a score out of 5.`
  }
  return `Your order #${displayId} arrived a few days ago: how does it fit? If you have a minute, tell us the fit (small, true to size or big) and your score out of 5, and add a photo of you wearing it. Your face doesn't need to show.`
}

export default function ReviewRequestEmail(data: ReviewRequestEmailData) {
  const { firstName, displayId, kind, link, items } = data
  const storefrontUrl = process.env.STOREFRONT_URL ?? "https://dollupboutique.com"
  // A private order never shows a product, whatever the data says.
  const shown = kind === "private" ? [] : items
  const name = firstName || "there"

  return (
    <EmailLayout
      preview={pointsLine(kind)}
      storefrontUrl={storefrontUrl}
    >
      <Eyebrow>Doll Rewards</Eyebrow>
      <Heading>
        {kind === "private"
          ? `Hi ${name}, is everything OK?`
          : `Hi ${name}, how do you like your order?`}
      </Heading>
      <GoldLine />
      <Paragraph>{intro(kind, displayId)}</Paragraph>

      {shown.length > 0 ? (
        <Section style={{ margin: "0 0 16px 0" }}>
          {shown.map((item, i) => (
            <table
              key={i}
              width="100%"
              role="presentation"
              style={{ borderCollapse: "collapse", marginBottom: "8px" }}
            >
              <tbody>
                <tr>
                  {item.thumbnail ? (
                    <td width="56" style={{ paddingRight: "12px" }}>
                      <Img
                        src={item.thumbnail}
                        alt={item.title}
                        width="56"
                        height="56"
                        style={{ objectFit: "cover", borderRadius: "2px" }}
                      />
                    </td>
                  ) : null}
                  <td>
                    <Text
                      style={{
                        color: BRAND.ink,
                        fontFamily: serif,
                        fontSize: "15px",
                        margin: 0,
                      }}
                    >
                      {item.title}
                    </Text>
                  </td>
                </tr>
              </tbody>
            </table>
          ))}
        </Section>
      ) : null}

      <Callout>
        <Text
          style={{
            color: BRAND.ink,
            fontFamily: serif,
            fontSize: "16px",
            lineHeight: "24px",
            margin: 0,
          }}
        >
          {pointsLine(kind)}
        </Text>
        <Text style={{ color: BRAND.inkMuted, fontSize: "12px", margin: "8px 0 0 0" }}>
          1 point = Rs 1 off a future order.
        </Text>
      </Callout>

      <Section style={{ padding: "4px 0 16px 0" }}>
        <BlackButton href={link}>Tell us about your order</BlackButton>
      </Section>

      {kind === "photo" ? (
        <Text style={small}>We never share a photo without asking you first.</Text>
      ) : null}
      <Text style={small}>
        This link is just for you and stays open for 30 days.
      </Text>
    </EmailLayout>
  )
}
