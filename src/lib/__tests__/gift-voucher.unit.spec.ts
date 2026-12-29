import {
  dueAfterVoucher,
  newVoucherCode,
  newVoucherToken,
  normalizeVoucherCode,
  orderVoucherMur,
  parseVoucherRequest,
  voucherDateLabel,
  voucherExpiry,
  voucherReturnExpiry,
  voucherShareUrl,
  voucherStatus,
} from "../gift-voucher"

const request = {
  amount_mur: 1000,
  recipient_name: " Anaïs ",
  sender_name: "Maya",
  message: "Happy birthday!",
  buyer_name: "Maya R",
  buyer_phone: "5712 3456",
  buyer_email: "Maya@Example.com",
}

describe("voucher codes", () => {
  it("makes codes that normalise to themselves", () => {
    for (let i = 0; i < 200; i++) {
      const code = newVoucherCode()
      expect(code).toMatch(/^GIFT(-[2-9A-HJKMNP-Z]{4}){3}$/)
      expect(normalizeVoucherCode(code)).toBe(code)
    }
    expect(newVoucherToken()).toMatch(/^[A-Za-z0-9_-]{32}$/)
  })

  it("accepts the ways people type a code", () => {
    const want = "GIFT-AB2C-DE3F-GH4J"
    for (const typed of ["gift-ab2c-de3f-gh4j", " GIFT AB2C DE3F GH4J ", "GIFTAB2CDE3FGH4J", "ab2c-de3f-gh4j"]) {
      expect(normalizeVoucherCode(typed)).toBe(want)
    }
  })

  it("refuses anything else", () => {
    for (const typed of ["", "XMAS10", "GIFT-AB2C-DE3F", "GIFT-AB2C-DE3F-GH40", null, 12, "A".repeat(500)]) {
      expect(normalizeVoucherCode(typed)).toBeNull()
    }
  })

  it("reads a code whose own body starts with GIFT-like letters only once", () => {
    // 12 characters: always the body, never "prefix + 8".
    expect(normalizeVoucherCode("GHFT-AB2C-DE3F")).toBe("GIFT-GHFT-AB2C-DE3F")
  })
})

describe("voucherStatus", () => {
  const now = new Date("2027-01-10T08:00:00Z")
  const v = { status: "active", balance_mur: 500, expires_at: "2027-06-01T00:00:00Z" }
  it("works out used and expired", () => {
    expect(voucherStatus(v, now)).toBe("active")
    expect(voucherStatus({ ...v, balance_mur: 0 }, now)).toBe("used")
    expect(voucherStatus({ ...v, expires_at: "2027-01-01T00:00:00Z" }, now)).toBe("expired")
    expect(voucherStatus({ ...v, status: "pending" }, now)).toBe("pending")
    expect(voucherStatus({ ...v, status: "cancelled", balance_mur: 0 }, now)).toBe("cancelled")
  })
})

describe("voucherExpiry", () => {
  it("is the end of the same Mauritius day, a year later", () => {
    const e = voucherExpiry(new Date("2026-12-29T21:30:00Z")) // 30 Dec 01:30 in Mauritius
    expect(e.toISOString()).toBe("2027-12-30T19:59:59.999Z")
    expect(voucherDateLabel(e)).toBe("30 December 2027")
  })
  it("turns 29 February into 28 February", () => {
    expect(voucherDateLabel(voucherExpiry(new Date("2028-02-29T08:00:00Z")))).toBe("28 February 2029")
  })
})

describe("voucherReturnExpiry", () => {
  it("is the end of the Mauritius day, 30 days on, across a year end", () => {
    const e = voucherReturnExpiry(new Date("2026-12-29T21:30:00Z")) // 30 Dec 01:30 in Mauritius
    expect(e.toISOString()).toBe("2027-01-29T19:59:59.999Z")
  })
})

describe("parseVoucherRequest", () => {
  it("cleans a good website request", () => {
    expect(parseVoucherRequest(request, "website")).toEqual({
      ok: true,
      value: { ...request, recipient_name: "Anaïs", buyer_email: "maya@example.com" },
    })
  })
  it.each([
    ["amount_mur", { amount_mur: 499 }],
    ["amount_mur", { amount_mur: 10_001 }],
    ["amount_mur", { amount_mur: 750.5 }],
    ["amount_mur", { amount_mur: "1000" }],
    ["recipient_name", { recipient_name: " " }],
    ["sender_name", { sender_name: "" }],
    ["buyer_name", { buyer_name: "x".repeat(61) }],
    ["buyer_phone", { buyer_phone: "12" }],
    ["buyer_email", { buyer_email: "" }],
    ["buyer_email", { buyer_email: "maya@nowhere" }],
    ["message", { message: "x".repeat(201) }],
  ])("refuses a bad %s", (field, patch) => {
    expect(parseVoucherRequest({ ...request, ...patch }, "website")).toMatchObject({ ok: false, field })
  })
  it("lets the team leave out the email, phone and names", () => {
    const r = parseVoucherRequest({ amount_mur: 300, buyer_name: "Maya" }, "admin")
    expect(r).toMatchObject({ ok: true, value: { buyer_email: null, recipient_name: "", amount_mur: 300 } })
  })
})

describe("order amounts", () => {
  it("reads only a real voucher amount", () => {
    expect(orderVoucherMur({ gift_voucher_mur: 600 })).toBe(600)
    for (const v of [undefined, null, "", "x", -5]) expect(orderVoucherMur({ gift_voucher_mur: v })).toBe(0)
    expect(dueAfterVoucher(1000, { gift_voucher_mur: 600 })).toBe(400)
    expect(dueAfterVoucher(500, { gift_voucher_mur: 600 })).toBe(0)
    expect(dueAfterVoucher(500, null)).toBe(500)
  })
})

it("builds a WhatsApp link that keeps the emoji and the page link", () => {
  const url = voucherShareUrl({ recipient_name: "Anaïs", amount_mur: 1500, token: "tok" })
  expect(url.startsWith("https://api.whatsapp.com/send?text=")).toBe(true)
  const text = decodeURIComponent(url.split("text=")[1])
  expect(text).toContain("Rs 1,500")
  expect(text).toContain("🎁")
  expect(text).toMatch(/\/gift-voucher\/tok$/)
})
