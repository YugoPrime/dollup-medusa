import { Modules } from "@medusajs/framework/utils"
import { CHAT_MODULE } from "../../modules/chat"
import { escapeLike } from "./match-order"

export type CustomerRow = { id: string; has_account?: boolean | null; created_at?: Date | string | null }

// Registered customer first, else the newest. Null when there is none.
export function pickCustomer(customers: CustomerRow[]): CustomerRow | null {
  if (customers.length === 0) return null
  const time = (c: CustomerRow) => (c.created_at ? new Date(c.created_at).getTime() || 0 : 0)
  const newest = (list: CustomerRow[]) => [...list].sort((a, b) => time(b) - time(a))[0]
  const registered = customers.filter((c) => c.has_account)
  return newest(registered.length > 0 ? registered : customers)
}

export type LinkDeps = {
  query: { graph(args: any): Promise<{ data: any[] }> }
  remoteLink: { create(args: any): Promise<unknown> }
  chat: { updateContacts(args: any): Promise<unknown> }
  logger: { error(m: string): void }
}

// Never throws: linking is a side effect of ingesting an email.
export async function linkContactToCustomer(
  deps: LinkDeps,
  contactId: string,
  email: string,
): Promise<void> {
  try {
    const { data: contacts } = await deps.query.graph({
      entity: "chat_contact",
      fields: ["id", "link_status", "customer.id"],
      filters: { id: contactId },
    })
    const contact = contacts?.[0]
    if (contact?.customer?.id) {
      // Link exists: repair a status left behind by a half-finished earlier attempt.
      if (contact.link_status !== "auto" && contact.link_status !== "manual") {
        await deps.chat.updateContacts({ id: contactId, link_status: "auto" })
      }
      return
    }

    const { data: customers } = await deps.query.graph({
      entity: "customer",
      fields: ["id", "has_account", "created_at"],
      filters: { email: { $ilike: escapeLike(email.trim()) } },
      pagination: { order: { created_at: "DESC" }, take: 20 },
    })
    const pick = pickCustomer((customers ?? []) as CustomerRow[])
    if (!pick) return

    await deps.remoteLink.create({
      [CHAT_MODULE]: { chat_contact_id: contactId },
      [Modules.CUSTOMER]: { customer_id: pick.id },
    })
    await deps.chat.updateContacts({ id: contactId, link_status: "auto" })
  } catch (err) {
    deps.logger.error(`inbound-email: link contact failed: ${(err as Error)?.message ?? err}`)
  }
}
