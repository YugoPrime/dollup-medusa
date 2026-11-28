import { RapidoClient } from "../client"

const BASE = "https://rapido.test/merchant-api"

function mockFetch(status: number, body: unknown) {
  const fn = jest.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })
  global.fetch = fn as unknown as typeof fetch
  return fn
}

describe("RapidoClient#getOrder", () => {
  const realFetch = global.fetch
  afterEach(() => {
    global.fetch = realFetch
  })

  it("reads one order and maps it to its state", async () => {
    const fetchMock = mockFetch(200, {
      success: true,
      data: {
        orderId: "uuid-1",
        orderNumber: "RPD-2026-012615",
        status: "AT_HUB",
        codAmount: 800,
        codStatus: "PENDING",
        recipientName: "Someone",
        externalOrderRef: null,
        trackingNumbers: ["RPD-TRK-00008630"],
      },
    })
    const client = new RapidoClient({ apiKey: "k", baseUrl: BASE })

    const state = await client.getOrder("RPD-2026-012615")

    expect(fetchMock).toHaveBeenCalledWith(
      `${BASE}/orders/RPD-2026-012615`,
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ "x-api-key": "k" }),
      }),
    )
    expect(state).toEqual({
      orderNumber: "RPD-2026-012615",
      status: "AT_HUB",
      codAmount: 800,
      codStatus: "PENDING",
      externalOrderRef: null,
      trackingNumbers: ["RPD-TRK-00008630"],
    })
  })

  it("encodes the order number in the path", async () => {
    const fetchMock = mockFetch(200, {
      success: true,
      data: { orderNumber: "A B", status: "DELIVERED", codAmount: 0 },
    })
    const client = new RapidoClient({ apiKey: "k", baseUrl: BASE })

    await client.getOrder("A B")

    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/orders/A%20B`)
  })

  it("throws a plain error when Rapido doesn't know the order", async () => {
    mockFetch(404, { success: false, error: "Not found" })
    const client = new RapidoClient({ apiKey: "k", baseUrl: BASE })

    await expect(client.getOrder("RPD-2026-000001")).rejects.toThrow(
      "Rapido order RPD-2026-000001 not found",
    )
  })

  it("throws on another failure with Rapido's message", async () => {
    mockFetch(500, { success: false, error: "boom" })
    const client = new RapidoClient({ apiKey: "k", baseUrl: BASE })

    await expect(client.getOrder("RPD-2026-000002")).rejects.toThrow("boom")
  })

  it("defaults missing fields instead of returning undefined", async () => {
    mockFetch(200, {
      success: true,
      data: { orderNumber: "RPD-2026-000003", status: "DELIVERED" },
    })
    const client = new RapidoClient({ apiKey: "k", baseUrl: BASE })

    const state = await client.getOrder("RPD-2026-000003")

    expect(state).toEqual({
      orderNumber: "RPD-2026-000003",
      status: "DELIVERED",
      codAmount: 0,
      codStatus: null,
      externalOrderRef: null,
      trackingNumbers: [],
    })
  })
})

describe("RapidoClient#getOrder robustness", () => {
  const realFetch = global.fetch
  afterEach(() => {
    global.fetch = realFetch
  })

  it("gives every call a timeout", async () => {
    const fetchMock = mockFetch(200, { success: true, data: { orderNumber: "RPD-1", status: "AT_HUB" } })
    await new RapidoClient({ apiKey: "k", baseUrl: BASE }).getOrder("RPD-1")
    expect(fetchMock.mock.calls[0][1].signal).toBeDefined()
  })

  it("a 404 with an HTML body still says not found", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => {
        throw new SyntaxError("Unexpected token <")
      },
    }) as unknown as typeof fetch
    await expect(
      new RapidoClient({ apiKey: "k", baseUrl: BASE }).getOrder("RPD-2026-000009"),
    ).rejects.toThrow("Rapido order RPD-2026-000009 not found")
  })
})
