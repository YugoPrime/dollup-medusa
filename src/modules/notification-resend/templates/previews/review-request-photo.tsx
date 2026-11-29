import * as React from "react"

import ReviewRequestEmail from "../review-request"

export default function ReviewRequestPhotoPreview() {
  return (
    <ReviewRequestEmail
      firstName="Anais"
      displayId={1203}
      kind="photo"
      link="https://dollupboutique.com/review/abc123"
      items={[
        { title: "Satin Midi Dress", thumbnail: "https://placehold.co/112x112/FCE4E0/2A2A2A?text=Dress" },
        { title: "Linen Wrap Set", thumbnail: null },
      ]}
    />
  )
}
