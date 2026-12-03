import test from "node:test"
import assert from "node:assert/strict"
import {
  RETRY_DELAYS_MS,
  handleEmail,
  replayPending,
} from "../src/index.mjs"

const BYTES = new Uint8Array([1, 2, 3, 250, 255, 0, 10])

function makeMessage({ forward, rawFactory } = {}) {
  const calls = []
  return {
    calls,
    from: "a@x.test",
    to: "hello@y.test",
    forward:
      forward ??
      (async (dest) => {
        calls.push(["forward", dest])
      }),
    get raw() {
      calls.push(["raw"])
      if (rawFactory) return rawFactory()
      return new ReadableStream({
        start(c) {
          c.enqueue(BYTES)
          c.close()
        },
      })
    },
  }
}

function makeKv(initial = {}) {
  const store = new Map(Object.entries(initial))
  const puts = []
  const deletes = []
  return {
    store,
    puts,
    deletes,
    putThrows: false,
    async put(key, value, opts) {
      if (this.putThrows) throw new Error("kv down")
      puts.push({ key, value, opts })
      store.set(key, { value, metadata: opts?.metadata })
    },
    async getWithMetadata(key, type) {
      assert.equal(type, "arrayBuffer")
      const e = store.get(key)
      if (!e) return { value: null, metadata: null }
      return { value: e.value, metadata: e.metadata }
    },
    async list(opts) {
      const keys = [...store.keys()]
        .filter((k) => k.startsWith(opts?.prefix ?? ""))
        .slice(0, opts?.limit ?? 1000)
        .map((name) => ({ name }))
      return { keys, list_complete: true }
    },
    async delete(key) {
      deletes.push(key)
      store.delete(key)
    },
  }
}

function makeEnv(kv = makeKv()) {
  return {
    BACKEND_URL: "https://api.test",
    GMAIL_DESTINATION: "gmail@test.dev",
    INBOUND_EMAIL_SECRET: "s3cret",
    PENDING: kv,
  }
}

function fetchSeq(statuses, log) {
  let i = 0
  return async (url, init) => {
    log.push({ url, init })
    const s = statuses[Math.min(i++, statuses.length - 1)]
    if (s === "throw") throw new Error("network")
    return { status: s, ok: s >= 200 && s < 300 }
  }
}

const noSleep = async () => {}

test("retry delays", () => {
  assert.deepEqual(RETRY_DELAYS_MS, [0, 4000, 12000])
})

test("forward runs before any fetch", async () => {
  const msg = makeMessage()
  const log = []
  const order = []
  const fetchImpl = async (...a) => {
    order.push("fetch")
    msg.calls.push(["fetch"])
    return { status: 200, ok: true }
  }
  await handleEmail(msg, makeEnv(), { fetchImpl, sleep: noSleep })
  assert.equal(msg.calls[0][0], "forward")
  assert.equal(msg.calls[0][1], "gmail@test.dev")
  assert.ok(msg.calls.findIndex((c) => c[0] === "fetch") > 0)
  assert.ok(msg.calls.findIndex((c) => c[0] === "raw") > 0)
})

test("forward throws -> rejects, no fetch, no KV", async () => {
  const msg = makeMessage({
    forward: async () => {
      throw new Error("fwd")
    },
  })
  const kv = makeKv()
  const log = []
  await assert.rejects(
    handleEmail(msg, makeEnv(kv), { fetchImpl: fetchSeq([200], log), sleep: noSleep }),
    /fwd/
  )
  assert.equal(log.length, 0)
  assert.equal(kv.puts.length, 0)
})

test("backend 200 -> one fetch with right headers and bytes, no KV", async () => {
  const msg = makeMessage()
  const kv = makeKv()
  const log = []
  await handleEmail(msg, makeEnv(kv), { fetchImpl: fetchSeq([200], log), sleep: noSleep })
  assert.equal(log.length, 1)
  assert.equal(log[0].url, "https://api.test/hooks/inbound-email")
  const { init } = log[0]
  assert.equal(init.method, "POST")
  assert.equal(init.headers["Authorization"], "Bearer s3cret")
  assert.equal(init.headers["Content-Type"], "message/rfc822")
  assert.equal(init.headers["X-Envelope-From"], "a@x.test")
  assert.equal(init.headers["X-Envelope-To"], "hello@y.test")
  assert.deepEqual([...init.body], [...BYTES])
  assert.ok(init.signal)
  assert.equal(kv.puts.length, 0)
})

test("backend 500 x3 -> 3 fetches, sleeps, then KV put, resolves", async () => {
  const msg = makeMessage()
  const kv = makeKv()
  const log = []
  const sleeps = []
  await handleEmail(msg, makeEnv(kv), {
    fetchImpl: fetchSeq([500], log),
    sleep: async (ms) => {
      sleeps.push(ms)
    },
  })
  assert.equal(log.length, 3)
  assert.deepEqual(sleeps.filter((m) => m > 0), [4000, 12000])
  assert.equal(kv.puts.length, 1)
  const p = kv.puts[0]
  assert.ok(p.key.startsWith("pending:"))
  assert.deepEqual([...p.value], [...BYTES])
  assert.deepEqual(p.opts.metadata, { from: "a@x.test", to: "hello@y.test" })
  assert.equal(p.opts.expirationTtl, 604800)
})

test("raw read failure after forward -> resolves, no fetch", async () => {
  const msg = makeMessage({
    rawFactory: () => {
      throw new Error("raw")
    },
  })
  const log = []
  await handleEmail(msg, makeEnv(), { fetchImpl: fetchSeq([200], log), sleep: noSleep })
  assert.equal(log.length, 0)
})

test("KV put throws -> still resolves", async () => {
  const kv = makeKv()
  kv.putThrows = true
  const log = []
  await handleEmail(makeMessage(), makeEnv(kv), { fetchImpl: fetchSeq([503], log), sleep: noSleep })
  assert.equal(log.length, 3)
})

test("backend 400 -> one fetch, no KV", async () => {
  const kv = makeKv()
  const log = []
  await handleEmail(makeMessage(), makeEnv(kv), { fetchImpl: fetchSeq([400], log), sleep: noSleep })
  assert.equal(log.length, 1)
  assert.equal(kv.puts.length, 0)
})

test("network error retried 3 times then KV", async () => {
  const kv = makeKv()
  const log = []
  await handleEmail(makeMessage(), makeEnv(kv), { fetchImpl: fetchSeq(["throw"], log), sleep: noSleep })
  assert.equal(log.length, 3)
  assert.equal(kv.puts.length, 1)
})

test("401, 404 and 429 are retried", async () => {
  for (const s of [401, 404, 429]) {
    const kv = makeKv()
    const log = []
    await handleEmail(makeMessage(), makeEnv(kv), { fetchImpl: fetchSeq([s], log), sleep: noSleep })
    assert.equal(log.length, 3, `status ${s}`)
    assert.equal(kv.puts.length, 1)
  }
})

test("retry then success -> no KV", async () => {
  const kv = makeKv()
  const log = []
  await handleEmail(makeMessage(), makeEnv(kv), { fetchImpl: fetchSeq([500, 200], log), sleep: noSleep })
  assert.equal(log.length, 2)
  assert.equal(kv.puts.length, 0)
})

function seed(kv, key, from = "f@x", to = "t@x") {
  kv.store.set(key, { value: BYTES.buffer.slice(0), metadata: { from, to } })
}

test("replayPending outcomes per status", async () => {
  const cases = [
    [200, "sent"],
    [503, "kept"],
    [400, "dropped"],
    [401, "kept"],
    [404, "kept"],
    [429, "kept"],
    ["throw", "kept"],
  ]
  for (const [status, outcome] of cases) {
    const kv = makeKv()
    seed(kv, "pending:1:a")
    const log = []
    const res = await replayPending(makeEnv(kv), { fetchImpl: fetchSeq([status], log) })
    const expected = { sent: 0, kept: 0, dropped: 0, [outcome]: 1 }
    assert.deepEqual(res, expected, `status ${status}`)
    assert.equal(kv.deletes.length, outcome === "kept" ? 0 : 1, `status ${status}`)
    assert.equal(log[0].init.headers["X-Envelope-From"], "f@x")
  }
})

test("replayPending handles at most 25 items", async () => {
  const kv = makeKv()
  for (let i = 0; i < 40; i++) seed(kv, `pending:${i}:z`)
  const log = []
  const res = await replayPending(makeEnv(kv), { fetchImpl: fetchSeq([200], log) })
  assert.equal(log.length, 25)
  assert.equal(res.sent, 25)
})

test("replayPending: missing value is deleted and counted dropped", async () => {
  const kv = makeKv()
  kv.store.set("pending:9:gone", { value: null, metadata: null })
  const log = []
  const res = await replayPending(makeEnv(kv), { fetchImpl: fetchSeq([200], log) })
  assert.equal(log.length, 0)
  assert.deepEqual(kv.deletes, ["pending:9:gone"])
  assert.deepEqual(res, { sent: 0, kept: 0, dropped: 1 })
})
