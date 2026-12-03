import { timingSafeEqual } from "node:crypto"

/**
 * Constant-time check of an `Authorization: Bearer <secret>` header against
 * INBOUND_EMAIL_SECRET (trimmed, so a trailing newline in the env is harmless).
 * Shared by the route and the pre-body-parser middleware.
 */
export function inboundSecretOk(authHeader: string | string[] | undefined): boolean {
  const secret = (process.env.INBOUND_EMAIL_SECRET ?? "").trim()
  if (!secret) return false
  const value = Array.isArray(authHeader) ? authHeader[0] : authHeader
  if (typeof value !== "string" || !value.startsWith("Bearer ")) return false
  const given = Buffer.from(value.slice("Bearer ".length).trim())
  const expected = Buffer.from(secret)
  if (given.length !== expected.length) return false
  return timingSafeEqual(given, expected)
}
