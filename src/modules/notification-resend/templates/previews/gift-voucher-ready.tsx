import * as React from "react"
import { GiftVoucherReadyEmail } from "../gift-voucher"

export default function Preview() {
  return (
    <GiftVoucherReadyEmail
      storefrontUrl="https://dollupboutique.com"
      reference="GV1001"
      amountMur={1500}
      buyerName="Emilie Martin"
      recipientName="Anaïs"
      senderName="Emilie"
      message="Happy birthday! Treat yourself to something pretty."
      pageUrl="https://dollupboutique.com/gift-voucher/preview"
      code="GIFT-AB2C-DE3F-GH4J"
      expiresAt="2027-12-29T19:59:59.999Z"
      shareUrl="https://api.whatsapp.com/send?text=preview"
    />
  )
}
