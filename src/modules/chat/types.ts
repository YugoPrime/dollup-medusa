export type EmailMeta = {
  subject: string | null; message_id: string | null; in_reply_to: string | null; references: string[]
  from_address: string | null; from_name: string | null; to: string[]
  full_text: string | null            // decoded text with quoted history, capped at 100_000 chars
  different_sender: boolean; skipped_attachments: string[]
  matched_by: "thread" | "subject" | "recent_order" | "manual" | "none" | null
}
export type StoredAttachment = { kind: "image" | "document"; url_r2: string; mime: string; size: number; filename: string | null }
