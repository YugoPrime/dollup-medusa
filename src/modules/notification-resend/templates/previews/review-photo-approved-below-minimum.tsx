import * as React from "react"

import ReviewPhotoApprovedEmail from "../review-photo-approved"

export default function ReviewPhotoApprovedBelowMinimumPreview() {
  return (
    <ReviewPhotoApprovedEmail
      firstName="Anais"
      pointsAdded={25}
      balance={50}
      balanceMur={50}
      minRedeem={150}
      minRedeemMur={150}
      shopUrl="https://dollupboutique.com/shop"
    />
  )
}
