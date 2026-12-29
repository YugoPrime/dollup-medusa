import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class MigrationGiftVoucher20261229120000 extends Migration {
  async up(): Promise<void> {
    this.addSql(
      'create table if not exists "gift_voucher" (' +
        '"id" text not null, ' +
        '"number" serial not null, ' +
        '"code" text not null, ' +
        '"token" text not null, ' +
        `"status" text check ("status" in ('pending', 'active', 'cancelled')) not null default 'pending', ` +
        '"amount_mur" integer not null check ("amount_mur" > 0), ' +
        // The last line of defence: the database itself refuses an overspend.
        '"balance_mur" integer not null check ("balance_mur" >= 0 and "balance_mur" <= "amount_mur"), ' +
        `"recipient_name" text not null default '', ` +
        `"sender_name" text not null default '', ` +
        `"message" text not null default '', ` +
        '"buyer_name" text not null, ' +
        `"buyer_phone" text not null default '', ` +
        '"buyer_email" text null, ' +
        '"source" text not null, ' +
        '"payment_method" text null, ' +
        '"paid_at" timestamptz null, ' +
        '"expires_at" timestamptz null, ' +
        '"cancelled_at" timestamptz null, ' +
        '"emailed_at" timestamptz null, ' +
        '"created_at" timestamptz not null default now(), ' +
        '"updated_at" timestamptz not null default now(), ' +
        '"deleted_at" timestamptz null, ' +
        'constraint "gift_voucher_pkey" primary key ("id"));',
    )
    // GV1001 reads better than GV1 and can't be mistaken for a test.
    this.addSql('alter sequence "gift_voucher_number_seq" restart with 1001;')
    this.addSql('create unique index if not exists "IDX_gift_voucher_code_unique" on "gift_voucher" ("code") where deleted_at is null;')
    this.addSql('create unique index if not exists "IDX_gift_voucher_token_unique" on "gift_voucher" ("token") where deleted_at is null;')
    this.addSql('create index if not exists "IDX_gift_voucher_created_at" on "gift_voucher" ("created_at");')

    this.addSql(
      'create table if not exists "gift_voucher_use" (' +
        '"id" text not null, ' +
        '"voucher_id" text not null references "gift_voucher" ("id"), ' +
        '"order_id" text not null, ' +
        '"order_display_id" integer null, ' +
        '"amount_mur" integer not null, ' +
        '"balance_after_mur" integer not null, ' +
        '"created_at" timestamptz not null default now(), ' +
        '"updated_at" timestamptz not null default now(), ' +
        '"deleted_at" timestamptz null, ' +
        'constraint "gift_voucher_use_pkey" primary key ("id"));',
    )
    this.addSql('create index if not exists "IDX_gift_voucher_use_voucher" on "gift_voucher_use" ("voucher_id");')
    this.addSql('create index if not exists "IDX_gift_voucher_use_order" on "gift_voucher_use" ("order_id");')
  }

  async down(): Promise<void> {
    this.addSql('drop table if exists "gift_voucher_use" cascade;')
    this.addSql('drop table if exists "gift_voucher" cascade;')
  }
}
