import { readFileSync } from "fs"
import { join } from "path"
import { parseInboundEmail } from "../parse"
import { classifySkip } from "../classify"

const load = (name: string) =>
  parseInboundEmail(new Uint8Array(readFileSync(join(__dirname, "fixtures", name))))

describe("classifySkip", () => {
  it("Auto-Submitted: auto-replied -> auto_reply", async () => {
    expect(classifySkip(await load("auto-reply.eml"), "absent@example.com")).toBe("auto_reply")
  })

  it("Precedence: bulk -> auto_reply", async () => {
    const p = await load("gmail-reply-en.eml")
    p.headers["precedence"] = "bulk"
    expect(classifySkip(p, "jane@example.com")).toBe("auto_reply")
  })

  it("Auto-Submitted: no -> null", async () => {
    const p = await load("gmail-reply-en.eml")
    p.headers["auto-submitted"] = "no"
    expect(classifySkip(p, "jane@example.com")).toBeNull()
  })

  it("X-Auto-Response-Suppress alone (Exchange human mail) -> null", async () => {
    const p = await load("gmail-reply-en.eml")
    p.headers["x-auto-response-suppress"] = "All"
    expect(classifySkip(p, "jane@example.com")).toBeNull()
  })

  it("Precedence: list -> null", async () => {
    const p = await load("gmail-reply-en.eml")
    p.headers["precedence"] = "list"
    expect(classifySkip(p, "jane@example.com")).toBeNull()
  })

  it("X-Autoreply / X-Autorespond -> auto_reply", async () => {
    const a = await load("gmail-reply-en.eml")
    a.headers["x-autoreply"] = "yes"
    expect(classifySkip(a, null)).toBe("auto_reply")
    const b = await load("gmail-reply-en.eml")
    b.headers["x-autorespond"] = "yes"
    expect(classifySkip(b, null)).toBe("auto_reply")
  })

  it("Auto-Submitted with params and mixed case -> auto_reply; No; x -> null", async () => {
    const p = await load("gmail-reply-en.eml")
    p.headers["auto-submitted"] = "Auto-Generated; foo=bar"
    expect(classifySkip(p, null)).toBe("auto_reply")
    p.headers["auto-submitted"] = "No ; foo=bar"
    expect(classifySkip(p, null)).toBeNull()
  })

  it("any multipart/report, including a read receipt, -> bounce", async () => {
    const p = await load("gmail-reply-en.eml")
    p.headers["content-type"] =
      "multipart/report; report-type=disposition-notification; boundary=x"
    expect(classifySkip(p, "jane@example.com")).toBe("bounce")
  })

  it("bounce via MAILER-DAEMON envelope", async () => {
    expect(classifySkip(await load("bounce.eml"), "MAILER-DAEMON@mx.example.net")).toBe("bounce")
  })

  it("bounce via multipart/report even with empty envelope", async () => {
    expect(classifySkip(await load("bounce.eml"), "")).toBe("bounce")
    expect(classifySkip(await load("bounce.eml"), null)).toBe("bounce")
  })

  it("bounce via postmaster envelope", async () => {
    const p = await load("gmail-reply-en.eml")
    expect(classifySkip(p, "postmaster@example.net")).toBe("bounce")
  })

  it("normal reply -> null", async () => {
    expect(classifySkip(await load("gmail-reply-en.eml"), "jane.doe@example.com")).toBeNull()
  })

  it("a customer address containing postmaster is not a bounce", async () => {
    const p = await load("gmail-reply-en.eml")
    expect(classifySkip(p, "my.postmaster.fan@example.com")).toBeNull()
  })
})
