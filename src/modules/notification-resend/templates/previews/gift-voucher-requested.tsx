import * as React from "react"
import { GiftVoucherRequestedEmail } from "../gift-voucher"

export default function Preview() {
  return (
    <GiftVoucherRequestedEmail
      storefrontUrl="https://dollupboutique.com"
      reference="GV1001"
      amountMur={1500}
      buyerName="Emilie Martin"
      recipientName="Anaïs"
      senderName="Emilie"
      message="Happy birthday! Treat yourself to something pretty."
      pageUrl="https://dollupboutique.com/gift-voucher/preview"
    />
  )
}
