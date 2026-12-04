import { reviewRequestIntro } from "../../modules/notification-resend/templates/review-request"

describe("review request email intro", () => {
  it("photo: asks only for the photo, no fit question (Rahvi, 4 Dec 2026)", () => {
    const text = reviewRequestIntro("photo", 1273)
    expect(text).toBe(
      "If you have a minute, send us a photo of you wearing your order #1273 and a few words about it. Your face doesn't need to show.",
    )
  })

  it("no kind asks about the fit", () => {
    for (const kind of ["photo", "words", "private"] as const) {
      expect(reviewRequestIntro(kind, 1273)).not.toMatch(/how does it fit|tell us the fit|small, true to size or big/i)
    }
  })

  it("words and private never mention a photo", () => {
    expect(reviewRequestIntro("words", 1273)).not.toMatch(/photo/i)
    expect(reviewRequestIntro("private", 1273)).not.toMatch(/photo/i)
  })
})
