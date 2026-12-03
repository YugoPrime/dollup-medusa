import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { CHAT_MODULE } from "../../../modules/chat"
import type ChatModuleService from "../../../modules/chat/service"
import { inboundSecretOk } from "../../../lib/inbound-email/hook-auth"
import { buildEmailAlert } from "../../../lib/inbound-email/alert"
import { processInboundEmail, type IngestDeps } from "../../../lib/inbound-email/ingest"
import { linkContactToCustomer } from "../../../lib/inbound-email/link-customer"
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

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const logger = req.scope.resolve("logger") as Logger
  if (!inboundSecretOk(req.headers["authorization"])) {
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
    linkContactToCustomer: (contactId, email) =>
      linkContactToCustomer(
        {
          query,
          remoteLink: req.scope.resolve(ContainerRegistrationKeys.LINK) as any,
          chat: req.scope.resolve(CHAT_MODULE) as any,
          logger,
        },
        contactId,
        email,
      ),
    async alert(a) {
      const r = await sendTelegram(buildEmailAlert({ ...a, adminOrigin }))
      if (!r.ok && !("skipped" in r)) {
        // status/message only, never the alert text (customer name + preview)
        logger.warn(`inbound-email: telegram alert failed (${r.status}): ${r.message}`)
      }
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
