// A manual order (DM / Hermes) takes stock like a website order, but
// createOrderWorkflow emits no order.placed: the route itself must tell the
// storefront to refresh its catalog copies.
const runCreateOrder = jest.fn()
const runCreateReservations = jest.fn()
jest.mock("@medusajs/medusa/core-flows", () => ({
  createOrderWorkflow: () => ({ run: runCreateOrder }),
  createReservationsWorkflow: () => ({ run: runCreateReservations }),
}))

import { POST } from "../route"

const SECRET = "cd".repeat(32)
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
const query = { graph: jest.fn() }
const orderModule = { retrieveOrder: jest.fn() }

function makeReq(body: Record<string, unknown>) {
  return {
    body,
    scope: {
      resolve: (key: string) => {
        if (key === "logger") return logger
        if (key === "query") return query
        if (key === "order") return orderModule
        throw new Error(`unexpected resolve ${key}`)
      },
    },
  } as never
}

function makeRes() {
  const res = { status: jest.fn(), json: jest.fn() }
  res.status.mockReturnValue(res)
  res.json.mockReturnValue(res)
  return res
}

const validOrder = {
  variant_id: "variant_1",
  item_price: 1200,
  delivery_method: "home_delivery",
  customer_name: "Test Client",
  address: "Port Louis",
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe("POST /admin/dollup/manual-orders → storefront refresh", () => {
  const savedEnv = { ...process.env }
  let fetchSpy: jest.SpyInstance

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.STOREFRONT_REFRESH_SECRET = SECRET
    process.env.STOREFRONT_URL = "https://dollupboutique.com"
    fetchSpy = jest
      .spyOn(global, "fetch")
      .mockResolvedValue({ ok: true, status: 202 } as Response)
    runCreateOrder.mockResolvedValue({ result: { id: "order_77", display_id: 1300 } })
    runCreateReservations.mockResolvedValue({ result: [] })
    query.graph.mockImplementation(async ({ entity }: { entity: string }) =>
      entity === "variant"
        ? {
            data: [
              { id: "variant_1", title: "S", sku: "IS2573-S", product: { title: "Red Dress" } },
            ],
          }
        : {
            data: [
              {
                id: "order_77",
                items: [
                  {
                    id: "line_1",
                    variant: {
                      manage_inventory: true,
                      inventory_items: [
                        {
                          inventory_item_id: "iitem_1",
                          required_quantity: 1,
                          inventory: { location_levels: [{ location_id: "sloc_1" }] },
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          },
    )
    orderModule.retrieveOrder.mockResolvedValue({ items: [{ id: "line_1", quantity: 1 }] })
  })
  afterEach(() => {
    fetchSpy.mockRestore()
    process.env = { ...savedEnv }
  })

  it("tells the storefront once the order and its stock hold exist", async () => {
    const res = makeRes()
    await POST(makeReq(validOrder), res as never)
    await flush()

    expect(res.status).toHaveBeenCalledWith(201)
    expect(runCreateReservations).toHaveBeenCalled()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0][0]).toBe("https://dollupboutique.com/api/catalog-refresh")
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({
      reason: "manual-order",
      order_id: "order_77",
    })
  })

  it("still answers 201 when the storefront can't be reached", async () => {
    fetchSpy.mockRejectedValue(new Error("ECONNREFUSED"))
    const res = makeRes()
    await POST(makeReq(validOrder), res as never)
    await flush()

    expect(res.status).toHaveBeenCalledWith(201)
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("ECONNREFUSED"))
  })

  it("says nothing to the storefront when the order is refused", async () => {
    const res = makeRes()
    await POST(makeReq({ ...validOrder, address: "" }), res as never)
    await flush()

    expect(res.status).toHaveBeenCalledWith(400)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
