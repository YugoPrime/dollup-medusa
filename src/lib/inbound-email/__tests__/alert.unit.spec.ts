import { buildEmailAlert } from "../alert"

const adminOrigin = "https://admin.dollupboutique.com"

describe("buildEmailAlert", () => {
  it("links the order and escapes HTML", () => {
    const out = buildEmailAlert({
      name: "Prishnee <Arian> & co",
      orderDisplayId: 1333,
      preview: "Hello <b>…",
      adminOrigin,
    })
    expect(out).toContain("📧")
    expect(out).toContain("#1333")
    expect(out).toContain(`<a href="https://admin.dollupboutique.com/orders?open=1333">`)
    expect(out).toContain("Prishnee &lt;Arian&gt; &amp; co")
    expect(out).toContain("Hello &lt;b&gt;…")
    expect(out).not.toContain("<Arian>")
  })

  it("links the inbox when there is no order", () => {
    const out = buildEmailAlert({ name: "A", orderDisplayId: null, preview: "x", adminOrigin })
    expect(out).toContain(`<a href="https://admin.dollupboutique.com/inbox">`)
    expect(out).not.toContain("#")
  })
})
