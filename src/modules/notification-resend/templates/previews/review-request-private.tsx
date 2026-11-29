import * as React from "react"

import ReviewRequestEmail from "../review-request"

export default function ReviewRequestPrivatePreview() {
  return (
    <ReviewRequestEmail
      firstName="Anais"
      displayId={1205}
      kind="private"
      link="https://dollupboutique.com/review/abc123"
      items={[]}
    />
  )
}
