import { readFileSync } from "node:fs"
import { join } from "node:path"
import { UnparseableEmailError } from "../../../../lib/inbound-email/parse"
import { POST } from "../route"

const mockTelegram: { result: any; calls: string[] } = { result: { ok: true }, calls: [] }
jest.mock("../../../../lib/inbound-email/match-order", () => ({
  ...jest.requireActual("../../../../lib/inbound-email/match-order"),
  createOrderLookup: () => ({
    findOrderIdByEmailMessageIds: async () => null,
    findOrderEmailById: async () => null,
    findOrderByDisplayId: async () => null,
    findRecentOrderByEmail: async () => null,
    hasAnyOrderByEmail: async () => true,
  }),
}))
jest.mock("../../../../lib/telegram", () => ({
  ...jest.requireActual("../../../../lib/telegram"),
  sendTelegram: async (text: string) => {
    mockTelegram.calls.push(text)
    return mockTelegram.result
  },
}))

const mockOverride: { fn: null | (() => Promise<unknown>) } = { fn: null }
jest.mock("../../../../lib/inbound-email/ingest", () => {
  const actual = jest.requireActual("../../../../lib/inbound-email/ingest")
  return {
    ...actual,
    processInboundEmail: (...args: unknown[]) =>
      mockOverride.fn ? mockOverride.fn() : (actual.processInboundEmail as any)(...args),
  }
})

const fx = (n: string) =>
  readFileSync(join(__dirname, "../../../../lib/inbound-email/__tests__/fixtures", `${n}.eml`))

function call(opts: { auth?: string; body?: unknown; logger?: any }) {
  const headers: Record<string, string> = {}
  if (opts.auth !== undefined) headers.authorization = opts.auth
  const logger = opts.logger ?? { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
  const scope = {
    resolve: (k: string) => (k === "logger" ? logger : {}),
  }
  const out: { status?: number; json?: any } = {}
  const res: any = {
    status(n: number) {
      out.status = n
      return res
    },
    json(j: any) {
      out.json = j
      return res
    },
  }
  return POST({ headers, body: opts.body, scope } as any, res).then(() => out)
}

describe("POST /hooks/inbound-email", () => {
  const OLD = process.env.INBOUND_EMAIL_SECRET
  beforeEach(() => {
    process.env.INBOUND_EMAIL_SECRET = "s3cret-value"
  })
  afterEach(() => {
    mockOverride.fn = null
  })
  afterAll(() => {
    if (OLD === undefined) delete process.env.INBOUND_EMAIL_SECRET
    else process.env.INBOUND_EMAIL_SECRET = OLD
  })

  it("401 with no header", async () => {
    expect((await call({ body: fx("auto-reply") })).status).toBe(401)
  })
  it("401 with a wrong secret (same length)", async () => {
    expect((await call({ auth: "Bearer s3cret-valuX", body: fx("auto-reply") })).status).toBe(401)
  })
  it("401 with a wrong secret (different length)", async () => {
    expect((await call({ auth: "Bearer short", body: fx("auto-reply") })).status).toBe(401)
  })
  it("401 when the env is unset", async () => {
    delete process.env.INBOUND_EMAIL_SECRET
    expect((await call({ auth: "Bearer ", body: fx("auto-reply") })).status).toBe(401)
    expect((await call({ auth: "Bearer undefined", body: fx("auto-reply") })).status).toBe(401)
  })
  it("a secret with a trailing newline in the env still authenticates", async () => {
    process.env.INBOUND_EMAIL_SECRET = "s3cret-value\n"
    const r = await call({ auth: "Bearer s3cret-value", body: fx("auto-reply") })
    expect(r.status).toBe(200)
  })
  it("200 skipped for an auto-reply", async () => {
    const r = await call({ auth: "Bearer s3cret-value", body: fx("auto-reply") })
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ status: "skipped", reason: "auto_reply" })
  })
  it("400 for an empty body", async () => {
    const r = await call({ auth: "Bearer s3cret-value", body: Buffer.from("") })
    expect(r.status).toBe(400)
    expect(r.json).toEqual({ error: "unparseable" })
  })
  it("400 when the body is not a Buffer", async () => {
    expect((await call({ auth: "Bearer s3cret-value", body: { a: 1 } })).status).toBe(400)
  })
  it("400 when the pipeline throws UnparseableEmailError", async () => {
    mockOverride.fn = async () => {
      throw new UnparseableEmailError()
    }
    const r = await call({ auth: "Bearer s3cret-value", body: Buffer.from("garbage") })
    expect(r.status).toBe(400)
    expect(r.json).toEqual({ error: "unparseable" })
  })
  it("500 when the pipeline throws anything else", async () => {
    mockOverride.fn = async () => {
      throw new Error("db down")
    }
    const r = await call({ auth: "Bearer s3cret-value", body: Buffer.from("x") })
    expect(r.status).toBe(500)
    expect(r.json).toEqual({ error: "internal" })
  })

  describe("telegram alert failures", () => {
    afterEach(() => {
      mockTelegram.result = { ok: true }
      mockTelegram.calls = []
    })
    const run = async () => {
      const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
      const scope = {
        resolve: (k: string) =>
          k === "logger"
            ? logger
            : k === "chat"
              ? {
                  ingestInboundEmail: async () => ({
                    message: { id: "m" },
                    thread: {},
                    contact: { id: "c", display_name: "Jane", link_status: "auto" },
                    duplicate: false,
                  }),
                }
              : {},
      }
      const out: any = {}
      const res: any = {
        status: (n: number) => ((out.status = n), res),
        json: (j: any) => ((out.json = j), res),
      }
      await POST(
        { headers: { authorization: "Bearer s3cret-value" }, body: fx("gmail-reply-en"), scope } as any,
        res,
      )
      return { logger, out }
    }
    it("logs a warning with status/message only (never the text) when Telegram fails", async () => {
      mockTelegram.result = { ok: false, status: 400, message: "chat not found" }
      const { logger, out } = await run()
      expect(out.status).toBe(200)
      expect(logger.warn).toHaveBeenCalledTimes(1)
      const msg = String(logger.warn.mock.calls[0][0])
      expect(msg).toContain("400")
      expect(msg).toContain("chat not found")
      expect(mockTelegram.calls).toHaveLength(1)
      expect(msg).not.toContain(mockTelegram.calls[0])
    })
    it("does not warn when Telegram is simply skipped", async () => {
      mockTelegram.result = { ok: false, skipped: true }
      const { logger } = await run()
      expect(mockTelegram.calls).toHaveLength(1)
      expect(logger.warn).not.toHaveBeenCalled()
    })
  })
})
