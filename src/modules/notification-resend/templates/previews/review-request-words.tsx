import * as React from "react"

import ReviewRequestEmail from "../review-request"

export default function ReviewRequestWordsPreview() {
  return (
    <ReviewRequestEmail
      firstName="Anais"
      displayId={1204}
      kind="words"
      link="https://dollupboutique.com/review/abc123"
      items={[{ title: "Lace Bralette", thumbnail: "https://placehold.co/112x112/FCE4E0/2A2A2A?text=Bra" }]}
    />
  )
}
