import { stripQuotedReply } from "../strip-quotes"

describe("stripQuotedReply", () => {
  it("cuts at an English attribution line", () => {
    expect(
      stripQuotedReply("Hi there\n\nOn Mon, 1 Dec 2026, Bob <b@x.com> wrote:\n> old")
    ).toBe("Hi there")
  })

  it("joins a wrapped English attribution line", () => {
    const t =
      "Thanks\n\nOn Mon, 30 Nov 2026 at 10:34, Doll Up Boutique Customer Service Team <\nhello@dollupboutique.com> wrote:\n\n> old"
    expect(stripQuotedReply(t)).toBe("Thanks")
  })

  it("cuts at a French attribution line", () => {
    expect(
      stripQuotedReply("Merci\nLe 30 nov. 2026 à 10:34, Doll Up <h@d.com> a écrit :\n> x")
    ).toBe("Merci")
  })

  it("cuts at an Original Message separator", () => {
    expect(stripQuotedReply("Ok\n-----Original Message-----\nFrom: x\nold")).toBe("Ok")
    expect(stripQuotedReply("Ok\n---- original message ----\nold")).toBe("Ok")
  })

  it("positive: separator with spaces inside the dashes needs \\s*", () => {
    expect(stripQuotedReply("Ok\n----- Original Message -----\nold")).toBe("Ok")
  })

  it("positive: French attribution with no space before colon needs \\s?", () => {
    expect(stripQuotedReply("Merci\nLe 30 nov. 2026, Doll Up <h@d.com> a écrit:\n> x")).toBe("Merci")
  })

  it("does NOT cut a line that merely mentions Original Message", () => {
    const t = "Please see the Original Message below my note.\nStill my text"
    expect(stripQuotedReply(t)).toBe(t)
    expect(stripQuotedReply("Line one\nOriginal Message\nLine three")).toBe(
      "Line one\nOriginal Message\nLine three"
    )
  })

  it("does NOT cut an On ... wrote sentence that does not end with a colon", () => {
    const t = "On Monday my sister wrote to me about it\nso I replied"
    expect(stripQuotedReply(t)).toBe(t)
  })

  it("cuts Outlook EN From/Sent block", () => {
    expect(
      stripQuotedReply("Yes\n\nFrom: Doll Up <h@d.com>\nSent: Monday\nTo: me\nSubject: x\n\nold")
    ).toBe("Yes")
  })

  it("cuts Outlook FR De/Envoyé block", () => {
    expect(
      stripQuotedReply(
        "Oui\n\nDe : Doll Up <h@d.com>\nEnvoyé : lundi\nÀ : moi\nObjet : x\n\nancien"
      )
    ).toBe("Oui")
  })

  it("keeps a From: line that is not followed by Sent", () => {
    const t = "From: me, with love\nbye"
    expect(stripQuotedReply(t)).toBe(t)
  })

  it("removes trailing > lines", () => {
    expect(stripQuotedReply("Hello\n> quoted\n> more")).toBe("Hello")
  })

  it("removes signature lines", () => {
    expect(stripQuotedReply("Hello\n\nSent from my iPhone")).toBe("Hello")
    expect(stripQuotedReply("Bonjour\n\nEnvoyé de mon iPhone")).toBe("Bonjour")
    expect(stripQuotedReply("Hi\n\nGet Outlook for Android")).toBe("Hi")
  })

  it("returns the input unchanged when stripping leaves nothing", () => {
    const t = "On Mon, 1 Dec 2026, Bob <b@x.com> wrote:\n> only quote"
    expect(stripQuotedReply(t)).toBe(t)
  })

  it("handles CRLF", () => {
    expect(stripQuotedReply("Hi\r\n\r\nOn Mon, Bob wrote:\r\n> x")).toBe("Hi")
  })
})
