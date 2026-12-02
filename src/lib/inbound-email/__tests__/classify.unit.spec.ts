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

  it("X-Auto-Response-Suppress -> auto_reply", async () => {
    const p = await load("gmail-reply-en.eml")
    p.headers["x-auto-response-suppress"] = "All"
    expect(classifySkip(p, null)).toBe("auto_reply")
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
