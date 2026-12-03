// Cloudflare Email Worker for hello@dollupboutique.com.
// Order: forward to Gmail FIRST, then POST the raw MIME to the backend.
// No parsing, no hashing, no dependencies (Free plan: 10 ms CPU).

export const RETRY_DELAYS_MS = [0, 4000, 12000]

const TIMEOUT_MS = 8000
const PENDING_TTL_S = 604800
const REPLAY_LIMIT = 25

export async function postToBackend(env, raw, envelope, fetchImpl) {
  try {
    const res = await fetchImpl(`${env.BACKEND_URL}/hooks/inbound-email`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.INBOUND_EMAIL_SECRET}`,
        "Content-Type": "message/rfc822",
        "X-Envelope-From": envelope.from,
        "X-Envelope-To": envelope.to,
      },
      body: raw,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return { ok: res.status >= 200 && res.status < 300, status: res.status }
  } catch {
    // network error or timeout
    return { ok: false, status: 0 }
  }
}

// 404 never comes from the hook itself, only from infrastructure (a rollback image
// without the route, a proxy mid-deploy), so a retry fixes it.
function isRetryable(status) {
  return status === 0 || status === 401 || status === 404 || status === 429 || status >= 500
}

export async function handleEmail(message, env, deps) {
  const { fetchImpl, sleep } = deps

  // Gmail first. If this throws, let it reject: the sender retries.
  await message.forward(env.GMAIL_DESTINATION)

  // From here on, never reject (a rejection would duplicate the Gmail copy).
  try {
    let raw
    try {
      raw = new Uint8Array(await new Response(message.raw).arrayBuffer())
    } catch {
      console.log("inbound-email: raw read failed")
      return
    }

    const envelope = { from: message.from, to: message.to }
    let last = { ok: false, status: 0 }
    for (let i = 0; i < RETRY_DELAYS_MS.length; i++) {
      if (RETRY_DELAYS_MS[i] > 0) await sleep(RETRY_DELAYS_MS[i])
      last = await postToBackend(env, raw, envelope, fetchImpl)
      console.log(`inbound-email: attempt ${i + 1} status ${last.status} bytes ${raw.byteLength}`)
      if (last.ok) return
      if (!isRetryable(last.status)) {
        console.log(`inbound-email: not retrying, status ${last.status}`)
        return
      }
    }

    const key = `pending:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`
    try {
      await env.PENDING.put(key, raw, {
        metadata: envelope,
        expirationTtl: PENDING_TTL_S,
      })
      console.log(`inbound-email: queued in KV bytes ${raw.byteLength}`)
    } catch {
      console.log("inbound-email: KV put failed")
    }
  } catch {
    console.log("inbound-email: unexpected error after forward")
  }
}

export async function replayPending(env, deps) {
  const { fetchImpl } = deps
  const result = { sent: 0, kept: 0, dropped: 0 }
  const listed = await env.PENDING.list({ prefix: "pending:", limit: REPLAY_LIMIT })
  const keys = listed.keys.slice(0, REPLAY_LIMIT)

  for (const { name } of keys) {
    try {
      const { value, metadata } = await env.PENDING.getWithMetadata(name, "arrayBuffer")
      if (value == null) {
        await env.PENDING.delete(name)
        result.dropped++
        continue
      }
      const res = await postToBackend(
        env,
        new Uint8Array(value),
        { from: metadata?.from ?? "", to: metadata?.to ?? "" },
        fetchImpl
      )
      if (res.ok) {
        await env.PENDING.delete(name)
        result.sent++
      } else if (isRetryable(res.status)) {
        result.kept++
      } else {
        await env.PENDING.delete(name)
        result.dropped++
      }
    } catch {
      result.kept++
    }
  }
  console.log(`inbound-email: replay sent ${result.sent} kept ${result.kept} dropped ${result.dropped}`)
  return result
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export default {
  async email(message, env, ctx) {
    await handleEmail(message, env, { fetchImpl: fetch, sleep })
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(replayPending(env, { fetchImpl: fetch }))
  },
}
