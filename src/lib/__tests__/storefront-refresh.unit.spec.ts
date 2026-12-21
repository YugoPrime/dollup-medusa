import { notifyStorefrontCatalogChanged } from "../storefront-refresh"
import storefrontRefreshOnOrderPlaced, {
  config,
} from "../../subscribers/storefront-refresh-on-order-placed"

const SECRET = "ab".repeat(32)
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
const response = (status: number) =>
  ({ ok: status >= 200 && status < 300, status }) as Response

describe("notifyStorefrontCatalogChanged", () => {
  beforeEach(() => jest.clearAllMocks())

  it("stays quiet until STOREFRONT_REFRESH_SECRET is set", async () => {
    const fetch = jest.fn()
    await notifyStorefrontCatalogChanged(
      { reason: "order.placed", orderId: "order_1", logger },
      { fetch, env: { STOREFRONT_URL: "https://dollupboutique.com" } },
    )
    expect(fetch).not.toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it("posts the order to the storefront's catalog-refresh endpoint with the shared secret", async () => {
    const fetch = jest.fn().mockResolvedValue(response(202))
    await notifyStorefrontCatalogChanged(
      { reason: "order.placed", orderId: "order_1", logger },
      {
        fetch,
        env: { STOREFRONT_URL: "https://shop.example.com/", STOREFRONT_REFRESH_SECRET: SECRET },
      },
    )

    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe("https://shop.example.com/api/catalog-refresh")
    expect(init.method).toBe("POST")
    expect(init.headers).toEqual({
      "content-type": "application/json",
      authorization: `Bearer ${SECRET}`,
    })
    expect(JSON.parse(init.body)).toEqual({ reason: "order.placed", order_id: "order_1" })
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining("202"))
  })

  it("refuses to follow a redirect, which would drop the secret and fail quietly", async () => {
    const fetch = jest.fn().mockResolvedValue(response(202))
    await notifyStorefrontCatalogChanged(
      { reason: "order.placed", orderId: "order_1", logger },
      { fetch, env: { STOREFRONT_REFRESH_SECRET: SECRET } },
    )
    expect(fetch.mock.calls[0][1].redirect).toBe("error")
  })

  it("uses dollupboutique.com when STOREFRONT_URL is not set", async () => {
    const fetch = jest.fn().mockResolvedValue(response(202))
    await notifyStorefrontCatalogChanged(
      { reason: "order.placed", orderId: "order_1", logger },
      { fetch, env: { STOREFRONT_REFRESH_SECRET: SECRET } },
    )
    expect(fetch.mock.calls[0][0]).toBe("https://dollupboutique.com/api/catalog-refresh")
  })

  it("logs a warning on an error status and does not throw", async () => {
    const fetch = jest.fn().mockResolvedValue(response(401))
    await expect(
      notifyStorefrontCatalogChanged(
        { reason: "order.placed", orderId: "order_1", logger },
        { fetch, env: { STOREFRONT_REFRESH_SECRET: SECRET } },
      ),
    ).resolves.toBeUndefined()
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("HTTP 401"))
  })

  it("logs a warning when the storefront can't be reached and does not throw", async () => {
    const fetch = jest.fn().mockRejectedValue(new Error("ECONNREFUSED"))
    await expect(
      notifyStorefrontCatalogChanged(
        { reason: "order.placed", orderId: "order_1", logger },
        { fetch, env: { STOREFRONT_REFRESH_SECRET: SECRET } },
      ),
    ).resolves.toBeUndefined()
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("ECONNREFUSED"))
  })

  it("gives up when the storefront does not answer in time", async () => {
    const fetch = jest.fn(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(new Error("aborted by timeout")))
        }),
    )
    await notifyStorefrontCatalogChanged(
      { reason: "order.placed", orderId: "order_1", logger },
      { fetch: fetch as never, env: { STOREFRONT_REFRESH_SECRET: SECRET }, timeoutMs: 20 },
    )
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("aborted by timeout"))
  })
})

describe("storefront-refresh-on-order-placed", () => {
  const container = {
    resolve: (key: string) => {
      if (key === "logger") return logger
      throw new Error(`unexpected resolve ${key}`)
    },
  } as never
  const savedEnv = { ...process.env }
  let fetchSpy: jest.SpyInstance

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.STOREFRONT_REFRESH_SECRET = SECRET
    process.env.STOREFRONT_URL = "https://dollupboutique.com"
    fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue(response(202))
  })
  afterEach(() => {
    fetchSpy.mockRestore()
    process.env = { ...savedEnv }
  })

  it("listens to order.placed", () => {
    expect(config.event).toBe("order.placed")
  })

  it("tells the storefront about the placed order", async () => {
    await storefrontRefreshOnOrderPlaced({
      event: { name: "order.placed", data: { id: "order_9" } },
      container,
    } as never)

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0][0]).toBe("https://dollupboutique.com/api/catalog-refresh")
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({
      reason: "order.placed",
      order_id: "order_9",
    })
  })

  it("ignores an event without an order id", async () => {
    await storefrontRefreshOnOrderPlaced({
      event: { name: "order.placed", data: {} },
      container,
    } as never)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
