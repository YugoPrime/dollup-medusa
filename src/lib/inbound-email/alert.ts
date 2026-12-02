import { escapeTelegramHtml } from "../telegram"

export function buildEmailAlert(a: {
  name: string
  orderDisplayId: number | null
  preview: string
  adminOrigin: string
}): string {
  const origin = a.adminOrigin.replace(/\/+$/, "")
  const name = escapeTelegramHtml(a.name)
  const preview = escapeTelegramHtml(a.preview)
  const href =
    a.orderDisplayId === null
      ? `${origin}/inbox`
      : `${origin}/orders?open=${a.orderDisplayId}`
  const label = a.orderDisplayId === null ? "Open inbox" : `Open order #${a.orderDisplayId}`
  const head =
    a.orderDisplayId === null
      ? `📧 <b>${name}</b> sent an email`
      : `📧 <b>${name}</b> replied about order #${a.orderDisplayId}`
  return `${head}\n${preview}\n<a href="${href}">${label}</a>`
}
