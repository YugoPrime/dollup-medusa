import { timingSafeEqual } from "node:crypto"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

import { CHAT_MODULE } from "../../../modules/chat"
import type ChatModuleService from "../../../modules/chat/service"
import { buildEmailAlert } from "../../../lib/inbound-email/alert"
import { processInboundEmail, type IngestDeps } from "../../../lib/inbound-email/ingest"
import { createOrderLookup } from "../../../lib/inbound-email/match-order"
import { UnparseableEmailError } from "../../../lib/inbound-email/parse"
import { uploadInboxAttachmentToR2 } from "../../../lib/r2-inbox-uploader"
import { sendTelegram } from "../../../lib/telegram"

type Logger = { info: (m: string) => void; warn: (m: string) => void; error: (m: string) => void }

const header = (req: MedusaRequest, name: string): string | null => {
  const v = req.headers[name]
  const s = Array.isArray(v) ? v[0] : v
  return typeof s === "string" && s.trim() ? s.trim() : null
}

function secretOk(req: MedusaRequest): boolean {
  const secret = process.env.INBOUND_EMAIL_SECRET
  if (!secret) return false
  const auth = req.headers["authorization"]
  const value = Array.isArray(auth) ? auth[0] : auth
  if (typeof value !== "string" || !value.startsWith("Bearer ")) return false
  const given = Buffer.from(value.slice("Bearer ".length))
  const expected = Buffer.from(secret)
  if (given.length !== expected.length) return false
  return timingSafeEqual(given, expected)
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const logger = req.scope.resolve("logger") as Logger
  if (!secretOk(req)) {
    res.status(401).json({ error: "unauthorized" })
    return
  }

  const body = req.body as unknown
  if (!Buffer.isBuffer(body) || body.length === 0) {
    res.status(400).json({ error: "unparseable" })
    return
  }

  const adminOrigin = process.env.DOLLUP_ADMIN_ORIGIN || "https://admin.dollupboutique.com"
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY) as any

  const deps: IngestDeps = {
    chat: req.scope.resolve(CHAT_MODULE) as ChatModuleService,
    lookup: createOrderLookup(req.scope),
    upload: (buf, mime, key) => uploadInboxAttachmentToR2(buf, mime, key),
    log: (msg, err) => logger.error(`${msg}${err ? `: ${(err as Error)?.message ?? err}` : ""}`),
    async getOrderDisplayId(orderId) {
      const { data } = await query.graph({
        entity: "order",
        fields: ["id", "display_id"],
        filters: { id: orderId },
        pagination: { take: 1 },
      })
      const n = data?.[0]?.display_id
      return typeof n === "number" ? n : null
    },
    async linkContactToCustomer(contactId, email) {
      try {
        const { data: linked } = await query.graph({
          entity: "chat_contact",
          fields: ["id", "customer.id"],
          filters: { id: contactId },
        })
        if (linked?.[0]?.customer?.id) return

        const { data: customers } = await query.graph({
          entity: "customer",
          fields: ["id", "has_account", "created_at"],
          filters: { email: email.toLowerCase() },
          pagination: { order: { created_at: "DESC" }, take: 20 },
        })
        const list = (customers ?? []) as Array<{ id: string; has_account: boolean }>
        const pick = list.find((c) => c.has_account) ?? list[0]
        if (!pick) return

        const remoteLink = req.scope.resolve(ContainerRegistrationKeys.LINK) as any
        await remoteLink.create({
          [CHAT_MODULE]: { chat_contact_id: contactId },
          [Modules.CUSTOMER]: { customer_id: pick.id },
        })
        await (deps.chat as any).updateContacts({ id: contactId, link_status: "auto" })
      } catch (err) {
        logger.error(`inbound-email: link contact failed: ${(err as Error)?.message ?? err}`)
      }
    },
    async alert(a) {
      await sendTelegram(buildEmailAlert({ ...a, adminOrigin }))
    },
  }

  try {
    const result = await processInboundEmail(deps, body, {
      from: header(req, "x-envelope-from"),
      to: header(req, "x-envelope-to"),
    })
    if (result.status === "skipped") {
      res.status(200).json({ status: "skipped", reason: result.reason })
    } else {
      res.status(200).json({ status: "stored" })
    }
  } catch (err) {
    if (err instanceof UnparseableEmailError) {
      res.status(400).json({ error: "unparseable" })
      return
    }
    logger.error(`inbound-email: ingest failed: ${(err as Error)?.stack ?? err}`)
    res.status(500).json({ error: "internal" })
  }
}
