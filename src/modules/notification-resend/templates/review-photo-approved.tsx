import { Section, Text } from "@react-email/components"
import * as React from "react"

import type { ReviewPhotoApprovedEmailData } from "../../../lib/review-email-copy"
import { BlackButton, Callout, Eyebrow, GOLD, GoldLine } from "./_review-parts"
import { BRAND, EmailLayout, Heading, Paragraph, formatMur } from "./_layout"

export type { ReviewPhotoApprovedEmailData }

const serif = "Georgia, 'Times New Roman', serif"

export default function ReviewPhotoApprovedEmail(data: ReviewPhotoApprovedEmailData) {
  const { firstName, pointsAdded, balance, balanceMur, shopUrl } = data
  const storefrontUrl = shopUrl.replace(/\/shop\/?$/, "")

  return (
    <EmailLayout
      preview={`${pointsAdded} Doll Rewards points just landed in your account`}
      storefrontUrl={storefrontUrl}
    >
      <Eyebrow>Doll Rewards</Eyebrow>
      <Heading>Your photo points are in</Heading>
      <GoldLine />
      <Paragraph>
        Thank you{firstName ? `, ${firstName}` : ""}. We checked your photo and
        added the points to your Doll Rewards account.
      </Paragraph>

      <Callout>
        <Text
          style={{
            color: GOLD,
            fontSize: "11px",
            fontWeight: 700,
            letterSpacing: "0.22em",
            margin: "0 0 4px 0",
            textAlign: "center",
            textTransform: "uppercase",
          }}
        >
          Just added
        </Text>
        <Text
          style={{
            color: BRAND.ink,
            fontFamily: serif,
            fontSize: "30px",
            margin: "0 0 10px 0",
            textAlign: "center",
          }}
        >
          +{pointsAdded} points
        </Text>
        <Text
          style={{
            color: BRAND.inkSoft,
            fontSize: "14px",
            lineHeight: "22px",
            margin: 0,
            textAlign: "center",
          }}
        >
          Your balance is now {balance} points, worth {formatMur(balanceMur)} off
          your next order.
        </Text>
      </Callout>

      <Section style={{ padding: "4px 0 16px 0" }}>
        <BlackButton href={shopUrl}>Shop now</BlackButton>
      </Section>
    </EmailLayout>
  )
}
