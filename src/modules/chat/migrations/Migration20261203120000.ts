import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * Email channel for the chat module (order-email replies in the admin).
 *
 *   - chat_contact / chat_thread channel check gains 'email'
 *   - chat_message gains order_id, email_meta (jsonb), read_at
 *   - partial index on chat_message.order_id
 */
export class Migration20261203120000 extends Migration {
  async up(): Promise<void> {
    this.addSql('alter table if exists "chat_contact" drop constraint if exists "chat_contact_channel_check";')
    this.addSql(
      'alter table if exists "chat_contact" add constraint "chat_contact_channel_check" ' +
        "check (\"channel\" in ('whatsapp', 'messenger', 'instagram', 'email'));",
    )
    this.addSql('alter table if exists "chat_thread" drop constraint if exists "chat_thread_channel_check";')
    this.addSql(
      'alter table if exists "chat_thread" add constraint "chat_thread_channel_check" ' +
        "check (\"channel\" in ('whatsapp', 'messenger', 'instagram', 'email'));",
    )

    this.addSql('alter table if exists "chat_message" add column if not exists "order_id" text null;')
    this.addSql('alter table if exists "chat_message" add column if not exists "email_meta" jsonb null;')
    this.addSql('alter table if exists "chat_message" add column if not exists "read_at" timestamptz null;')
    this.addSql(
      'create index if not exists "IDX_chat_message_order_id" ' +
        'on "chat_message" ("order_id") where "order_id" is not null and "deleted_at" is null;',
    )
  }

  async down(): Promise<void> {
    this.addSql('drop index if exists "IDX_chat_message_order_id";')
    this.addSql('alter table if exists "chat_message" drop column if exists "read_at";')
    this.addSql('alter table if exists "chat_message" drop column if exists "email_meta";')
    this.addSql('alter table if exists "chat_message" drop column if exists "order_id";')

    // Rows using 'email' would violate the old check; remove them first.
    this.addSql('delete from "chat_thread" where "channel" = \'email\';')
    this.addSql('delete from "chat_contact" where "channel" = \'email\';')
    this.addSql('alter table if exists "chat_thread" drop constraint if exists "chat_thread_channel_check";')
    this.addSql(
      'alter table if exists "chat_thread" add constraint "chat_thread_channel_check" ' +
        "check (\"channel\" in ('whatsapp', 'messenger', 'instagram'));",
    )
    this.addSql('alter table if exists "chat_contact" drop constraint if exists "chat_contact_channel_check";')
    this.addSql(
      'alter table if exists "chat_contact" add constraint "chat_contact_channel_check" ' +
        "check (\"channel\" in ('whatsapp', 'messenger', 'instagram'));",
    )
  }
}
