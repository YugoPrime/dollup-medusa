/**
 * Tells the storefront (DUB-front `POST /api/catalog-refresh`) that an order
 * just took stock, so it refreshes its in-memory catalog copies at once. On
 * its own the storefront refreshes them every 5 minutes.
 *
 * Dormant until STOREFRONT_REFRESH_SECRET is set (the same value as on the
 * storefront). Never throws: a failed call only means the storefront catches
 * up within 5 minutes by itself, and add-to-bag / checkout check stock anyway.
 */
type Logger = { info: (msg: string) => void; warn: (msg: string) => void }

type Env = Record<string, string | undefined>

const DEFAULT_STOREFRONT_URL = "https://dollupboutique.com"
const TIMEOUT_MS = 10_000

export async function notifyStorefrontCatalogChanged(
  args: { reason: string; orderId: string; logger: Logger },
  deps: { fetch?: typeof fetch; env?: Env; timeoutMs?: number } = {},
): Promise<void> {
  const env = deps.env ?? process.env
  const secret = env.STOREFRONT_REFRESH_SECRET
  if (!secret) return

  const base = (env.STOREFRONT_URL || DEFAULT_STOREFRONT_URL).replace(/\/+$/, "")
  const label = `[storefront-refresh] ${args.reason} ${args.orderId}`
  try {
    const res = await (deps.fetch ?? fetch)(`${base}/api/catalog-refresh`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
      body: JSON.stringify({ reason: args.reason, order_id: args.orderId }),
      // A redirect (e.g. STOREFRONT_URL on a host that 301s to the apex)
      // would drop the Authorization header: fail loudly instead.
      redirect: "error",
      signal: AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS),
    })
    if (res.ok) args.logger.info(`${label} → ${res.status}`)
    else args.logger.warn(`${label} → HTTP ${res.status}`)
  } catch (err) {
    args.logger.warn(`${label} failed: ${(err as Error).message}`)
  }
}
