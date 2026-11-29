import { withOrderLock } from "../order-lock"

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

describe("withOrderLock", () => {
  it("runs two calls for the same order one after the other", async () => {
    const log: string[] = []
    const gate = deferred()

    const first = withOrderLock("order_1", async () => {
      log.push("first start")
      await gate.promise
      log.push("first end")
    })
    const second = withOrderLock("order_1", async () => {
      log.push("second start")
    })

    await Promise.resolve()
    expect(log).toEqual(["first start"])
    gate.resolve()
    await Promise.all([first, second])
    expect(log).toEqual(["first start", "first end", "second start"])
  })

  it("doesn't make different orders wait for each other", async () => {
    const log: string[] = []
    const gate = deferred()

    const a = withOrderLock("order_a", async () => {
      await gate.promise
      log.push("a")
    })
    const b = withOrderLock("order_b", async () => {
      log.push("b")
    })

    await b
    expect(log).toEqual(["b"])
    gate.resolve()
    await a
  })

  it("a failure in the first call doesn't block the second", async () => {
    const first = withOrderLock("order_1", async () => {
      throw new Error("boom")
    })
    const second = withOrderLock("order_1", async () => "done")

    await expect(first).rejects.toThrow("boom")
    await expect(second).resolves.toBe("done")
  })
})
