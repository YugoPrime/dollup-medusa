import * as React from "react"

import ReviewPhotoApprovedEmail from "../review-photo-approved"

export default function ReviewPhotoApprovedPreview() {
  return (
    <ReviewPhotoApprovedEmail
      firstName="Anais"
      pointsAdded={50}
      balance={175}
      balanceMur={175}
      minRedeem={150}
      minRedeemMur={150}
      shopUrl="https://dollupboutique.com/shop"
    />
  )
}
