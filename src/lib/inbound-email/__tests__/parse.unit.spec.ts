import { readFileSync } from "fs"
import { join } from "path"
import { parseInboundEmail, UnparseableEmailError } from "../parse"
import { stripQuotedReply } from "../strip-quotes"

const fx = (name: string) =>
  new Uint8Array(readFileSync(join(__dirname, "fixtures", name)))

describe("parseInboundEmail", () => {
  it("parses a Gmail reply and strips the quote", async () => {
    const p = await parseInboundEmail(fx("gmail-reply-en.eml"))
    expect(p.subject).toBe("Re: Order #1333 scheduled for delivery on 2026-12-01")
    expect(p.messageId?.startsWith("<")).toBe(true)
    expect(p.inReplyTo).toBe("<order-1333-notice@dollupboutique.com>")
    expect(p.references).toEqual([
      "<order-1333-notice@dollupboutique.com>",
      "<order-1333-earlier@dollupboutique.com>",
    ])
    expect(p.fromAddress).toBe("jane.doe@example.com")
    expect(p.fromName).toBe("Jane Doe")
    expect(p.to).toEqual(["hello@dollupboutique.com"])
    expect(p.date).toBeInstanceOf(Date)
    expect(p.headers["message-id"]).toBe(p.messageId)
    expect(stripQuotedReply(p.text)).toBe(
      "Hello, is it possible to schedule another date for the delivery? Because I urgently have to go out rn"
    )
  })

  it("French iPhone reply leaves only the new text", async () => {
    const p = await parseInboundEmail(fx("iphone-reply-fr.eml"))
    expect(p.fromName).toBe("Amélie Laval")
    expect(stripQuotedReply(p.text)).toBe("Bonjour, je peux passer samedi ?")
  })

  it("Outlook FR header block is cut", async () => {
    const p = await parseInboundEmail(fx("outlook-reply-fr.eml"))
    expect(stripQuotedReply(p.text)).toBe(
      "Bonjour, merci, je viendrai vendredi.\n\nCordialement,\nMarie"
    )
  })

  it("decodes ISO-8859-1 quoted-printable without mojibake", async () => {
    const p = await parseInboundEmail(fx("latin1-qp.eml"))
    expect(p.text).toContain("Est-ce que je peux changer la date ? Merci, Hélène")
    expect(p.fromName).toBe("Hélène")
  })

  it("converts html-only to text", async () => {
    const p = await parseInboundEmail(fx("html-only.eml"))
    expect(p.text).toBe("Merci beaucoup !")
    expect(p.text).not.toContain("<")
  })

  it("keeps paragraph breaks when converting html", async () => {
    const html = "<p>Un</p><p>Deux<br>trois</p><div>Quatre</div>"
    const raw = `From: a@b.com\r\nSubject: x\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n${html}\r\n`
    const p = await parseInboundEmail(new TextEncoder().encode(raw))
    expect(p.text).toBe("Un\n\nDeux\ntrois\n\nQuatre")
  })

  it("html text: collapses indentation, spaces table cells, drops noscript", async () => {
    const html =
      "<html><body>\n    <div>\n        Bonjour   a  tous\n    </div>\n    <noscript>enable js</noscript>\n    <table><tr><td>A</td><td>B</td></tr></table>\n</body></html>"
    const raw = `From: a@b.com\r\nSubject: x\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n${html}\r\n`
    const p = await parseInboundEmail(new TextEncoder().encode(raw))
    expect(p.text).toBe("Bonjour a tous\n\nA B")
  })

  it("returns attachments with type and size", async () => {
    const p = await parseInboundEmail(fx("attachments.eml"))
    expect(p.attachments.map((a) => [a.filename, a.mimeType, a.size])).toEqual([
      ["photo.jpg", "image/jpeg", 69],
      ["invoice.pdf", "application/pdf", 99],
      ["archive.zip", "application/zip", 51],
    ])
    expect(p.attachments[0].content).toBeInstanceOf(Uint8Array)
    expect(p.attachments[0].content.byteLength).toBe(69)
  })

  it("messageId is null when missing", async () => {
    const p = await parseInboundEmail(fx("no-message-id.eml"))
    expect(p.messageId).toBeNull()
    expect(p.inReplyTo).toBeNull()
    expect(p.references).toEqual([])
  })

  // postal-mime itself does not throw on garbage: [0,1,2] parses as a header-less
  // message whose text is the raw control bytes. We treat "no headers at all" as
  // not-an-email and throw, so the hook has one failure mode (400).
  it("garbage bytes throw UnparseableEmailError", async () => {
    await expect(parseInboundEmail(new Uint8Array([0, 1, 2]))).rejects.toBeInstanceOf(
      UnparseableEmailError
    )
  })

  it("empty input throws UnparseableEmailError", async () => {
    await expect(parseInboundEmail(new Uint8Array(0))).rejects.toBeInstanceOf(
      UnparseableEmailError
    )
  })
})
