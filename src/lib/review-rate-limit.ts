/**
 * Per-IP fixed-window rate limit for the review photo + submit routes. In
 * memory: the backend runs as one container, so a redeploy just resets the
 * counts.
 */

export const REVIEW_RATE_WINDOW_MS = 10 * 60 * 1000
/**
 * Browser-side POSTs only (real customer IPs). The GET is deliberately not
 * limited: the storefront server-renders it, so every view shares one IP.
 */
export const REVIEW_RATE_LIMITS = { photo: 20, submit: 10 }
export const RATE_LIMIT_MESSAGE = "Too many requests, please try again in a few minutes."

export type RateLimiter = {
  /** Counts one request for `key`; false once the window's limit is used up. */
  hit(key: string, now?: number): boolean
  size(): number
}

export function createRateLimiter(opts: {
  limit: number
  windowMs: number
  maxKeys?: number
}): RateLimiter {
  const maxKeys = opts.maxKeys ?? 10_000
  const windows = new Map<string, { start: number; count: number }>()
  let lastPrune = 0

  const prune = (now: number) => {
    for (const [k, w] of windows) {
      if (now - w.start >= opts.windowMs) windows.delete(k)
    }
    lastPrune = now
  }

  return {
    hit(key, now = Date.now()) {
      if (now - lastPrune >= opts.windowMs) prune(now)
      const w = windows.get(key)
      if (!w || now - w.start >= opts.windowMs) {
        windows.delete(key)
        // Hard cap between prunes: drop the oldest window (Map keeps insertion order).
        while (windows.size >= maxKeys) {
          const oldest = windows.keys().next().value
          if (oldest === undefined) break
          windows.delete(oldest)
        }
        windows.set(key, { start: now, count: 1 })
        return true
      }
      if (w.count >= opts.limit) return false
      w.count += 1
      return true
    },
    size: () => windows.size,
  }
}

type HeaderValue = string | string[] | undefined

function firstHeader(v: HeaderValue): string {
  return (Array.isArray(v) ? v[0] : v) ?? ""
}

/** cf-connecting-ip, else the first x-forwarded-for hop, else req.ip. */
export function clientIp(req: {
  headers: Record<string, HeaderValue>
  ip?: string
}): string {
  const cf = firstHeader(req.headers["cf-connecting-ip"]).trim()
  if (cf) return cf
  const hop = firstHeader(req.headers["x-forwarded-for"]).split(",")[0]?.trim()
  if (hop) return hop
  return req.ip || "unknown"
}

type Req = { headers: Record<string, HeaderValue>; ip?: string }
type Res = { status(code: number): { json(body: unknown): unknown } }

/** Express-style middleware with its own limiter (one per route). */
export function reviewRateLimit(limit: number, windowMs = REVIEW_RATE_WINDOW_MS) {
  const limiter = createRateLimiter({ limit, windowMs })
  return (req: Req, res: Res, next: () => void): void => {
    if (!limiter.hit(clientIp(req))) {
      res.status(429).json({ message: RATE_LIMIT_MESSAGE })
      return
    }
    next()
  }
}
