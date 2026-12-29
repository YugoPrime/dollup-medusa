import { defineMiddlewares } from "@medusajs/framework/http"
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { raw } from "express"

import { inboundSecretOk } from "../lib/inbound-email/hook-auth"

import { REVIEW_RATE_LIMITS, reviewRateLimit } from "../lib/review-rate-limit"

/** Per IP, per 10 minutes. */
const GIFT_VOUCHER_RATE_LIMITS = { request: 6, apply: 20 }

// Runs BEFORE raw() on /hooks/inbound-email so an unauthenticated caller can't
// make the server buffer a 26 MB body. The route re-checks (defence in depth).
export function inboundEmailAuth(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (!inboundSecretOk(req.headers["authorization"])) {
    res.status(401).json({ error: "unauthorized" })
    return
  }
  next()
}

// Bookmarklet runs in the user's tab on any shein.com host. Browser sends a
// CORS preflight OPTIONS before the POST. /hooks/* gets no auto-CORS from
// Medusa, so we add the headers manually here.
const ALLOWED_BOOKMARKLET_ORIGINS = new Set([
  "https://shein.com",
  "https://www.shein.com",
  "https://m.shein.com",
  "https://us.shein.com",
  "https://uk.shein.com",
  "https://fr.shein.com",
])

function bookmarkletCors(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const origin = req.headers.origin
  if (typeof origin === "string" && ALLOWED_BOOKMARKLET_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin)
    res.setHeader("Vary", "Origin")
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, x-preorder-bookmarklet-token",
    )
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS")
    res.setHeader("Access-Control-Max-Age", "86400")
  }
  if (req.method === "OPTIONS") {
    res.status(204).end()
    return
  }
  next()
}

export default defineMiddlewares({
  routes: [
    {
      matcher: "/hooks/meta/*",
      // Disable Medusa's built-in JSON body parser so it doesn't run before
      // our raw() middleware. Without this, Medusa parses the body first and
      // req.body is already a JS object by the time raw() sees it — HMAC would
      // hash a re-serialized string, not the original bytes Meta signed.
      bodyParser: false,
      middlewares: [
        // Parse the body as a raw Buffer up to 10MB. HMAC verification must
        // operate on the exact bytes Meta sent — JSON.parse + re-stringify
        // would change whitespace/key order and break the hash.
        raw({ type: "*/*", limit: "10mb" }),
      ],
    },
    {
      // Rapido webhook: HMAC over the raw body, so disable Medusa's JSON parser
      // and read the body as a Buffer (same reasoning as /hooks/meta/*).
      matcher: "/hooks/rapido",
      methods: ["POST"],
      bodyParser: false,
      middlewares: [raw({ type: "*/*", limit: "1mb" })],
    },
    {
      // Resend webhook: Svix signature over the raw body (same pattern as rapido).
      matcher: "/hooks/resend",
      methods: ["POST"],
      bodyParser: false,
      middlewares: [raw({ type: "*/*", limit: "1mb" })],
    },
    {
      // Inbound customer email (Cloudflare Email Worker): raw RFC 822 bytes, up to 26 MB.
      matcher: "/hooks/inbound-email",
      methods: ["POST"],
      bodyParser: false,
      middlewares: [inboundEmailAuth, raw({ type: "*/*", limit: "26mb" })],
    },
    {
      // Render-service callback: HMAC over the raw body (same pattern as rapido).
      matcher: "/hooks/story-render",
      methods: ["POST"],
      bodyParser: false,
      middlewares: [raw({ type: "*/*", limit: "256kb" })],
    },
    {
      matcher: "/admin/chat/uploads",
      methods: ["POST"],
      // Disable Medusa's JSON body parser so Busboy can read the multipart stream
      // directly. Without this, express.json() consumes the body first and the
      // upload handler hangs because req is already drained.
      bodyParser: false,
    },
    {
      // Sourcing draft-image upload posts the file as base64 inside a JSON body.
      // Medusa's default JSON body limit is 1MB; an image up to the route's
      // own 2MB cap base64-encodes to ~2.7MB. Without this override the parser
      // rejects the body before the route runs and the default error handler
      // returns "An unknown error occurred." with no usable trace.
      matcher: "/admin/sourcing/uploads",
      methods: ["POST"],
      bodyParser: { sizeLimit: "4mb" },
    },
    {
      // Newsletter banner upload: base64 JPEG/PNG (<= 1.5 MB decoded) in a JSON body.
      matcher: "/admin/newsletter/uploads",
      methods: ["POST"],
      bodyParser: { sizeLimit: "2mb" },
    },
    {
      // Newsletter CSV import: CSV text (<= 1,000,000 chars) in a JSON body.
      matcher: "/admin/newsletter/subscribers/import",
      methods: ["POST"],
      bodyParser: { sizeLimit: "2mb" },
    },
    {
      // Review submit: rate-limited per IP (src/lib/review-rate-limit.ts).
      // Sign-in is checked in the route (the /store/* router runs customer
      // auth with allowUnauthenticated, as for /store/loyalty/me).
      // Method-specific matchers are exact paths: this one doesn't cover /photo.
      // The GET is NOT limited: the storefront server-renders it from one IP,
      // and a 256-bit token can't be guessed.
      matcher: "/store/reviews/:token",
      methods: ["POST"],
      middlewares: [reviewRateLimit(REVIEW_RATE_LIMITS.submit)],
    },
    {
      // Review photo: base64 JPEG/PNG (<= 2 MB decoded) in a JSON body.
      matcher: "/store/reviews/:token/photo",
      methods: ["POST"],
      bodyParser: { sizeLimit: "3mb" },
      middlewares: [reviewRateLimit(REVIEW_RATE_LIMITS.photo)],
    },
    {
      // Gift voucher request: each one alerts the team, so keep it to a few per IP.
      matcher: "/store/gift-vouchers",
      methods: ["POST"],
      middlewares: [reviewRateLimit(GIFT_VOUCHER_RATE_LIMITS.request)],
    },
    {
      // Trying a code at checkout. 31^12 codes can't be guessed; this stops the noise.
      matcher: "/store/gift-vouchers/apply",
      methods: ["POST"],
      middlewares: [reviewRateLimit(GIFT_VOUCHER_RATE_LIMITS.apply)],
    },
    {
      // Bookmarklet route lives under /hooks/* because /admin/* and /store/*
      // both have global per-namespace middleware (admin-auth + publishable-
      // key check) registered by Medusa that can't be opted out per-route.
      // /hooks/* has no built-in auth and no built-in CORS — we add CORS
      // manually here and the route handler enforces the token check.
      matcher: "/hooks/preorder-bookmarklet",
      methods: ["POST", "OPTIONS"],
      middlewares: [bookmarkletCors],
    },
  ],
})
