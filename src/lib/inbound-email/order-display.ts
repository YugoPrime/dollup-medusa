import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

type Scope = { resolve: (key: any) => any }

// Adds order_display_id (the number staff see) to each message, using ONE
// query.graph call for the distinct order ids. No call when there are none.
export async function withOrderDisplayIds<T extends { order_id?: string | null }>(
  scope: Scope,
  messages: T[]
): Promise<Array<T & { order_display_id: number | null }>> {
  const ids = [...new Set(messages.map((m) => m.order_id).filter((v): v is string => !!v))]
  const display = new Map<string, number>()
  if (ids.length) {
    const query: any = scope.resolve(ContainerRegistrationKeys.QUERY)
    const { data } = await query.graph({
      entity: "order",
      fields: ["id", "display_id"],
      filters: { id: ids },
    })
    for (const o of data ?? []) display.set(o.id, o.display_id)
  }
  return messages.map((m) => ({
    ...m,
    order_display_id: m.order_id ? display.get(m.order_id) ?? null : null,
  }))
}
