import { inboundEmailAuth } from "../middlewares"

function run(auth?: string) {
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
  const next = jest.fn()
  inboundEmailAuth({ headers: auth === undefined ? {} : { authorization: auth } } as any, res, next)
  return { out, next }
}

describe("inboundEmailAuth middleware (runs before raw())", () => {
  const OLD = process.env.INBOUND_EMAIL_SECRET
  beforeEach(() => {
    process.env.INBOUND_EMAIL_SECRET = "s3cret-value"
  })
  afterAll(() => {
    if (OLD === undefined) delete process.env.INBOUND_EMAIL_SECRET
    else process.env.INBOUND_EMAIL_SECRET = OLD
  })

  it("401 and no next without a header", () => {
    const { out, next } = run()
    expect(out.status).toBe(401)
    expect(next).not.toHaveBeenCalled()
  })
  it("401 with a wrong secret", () => {
    const { out, next } = run("Bearer nope")
    expect(out.status).toBe(401)
    expect(next).not.toHaveBeenCalled()
  })
  it("401 when the env secret is unset", () => {
    delete process.env.INBOUND_EMAIL_SECRET
    const { out, next } = run("Bearer undefined")
    expect(out.status).toBe(401)
    expect(next).not.toHaveBeenCalled()
  })
  it("calls next with the right secret (env trailing newline tolerated)", () => {
    process.env.INBOUND_EMAIL_SECRET = "s3cret-value\n"
    const { out, next } = run("Bearer s3cret-value")
    expect(out.status).toBeUndefined()
    expect(next).toHaveBeenCalledTimes(1)
  })
})
