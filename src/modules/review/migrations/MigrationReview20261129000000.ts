import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class MigrationReview20261129000000 extends Migration {
  async up(): Promise<void> {
    this.addSql(
      'create table if not exists "review_request" (' +
        '"id" text not null, ' +
        '"order_id" text not null, ' +
        '"token" text not null, ' +
        '"kind" text check ("kind" in (\'photo\', \'words\', \'private\')) not null, ' +
        '"expires_at" timestamptz not null, ' +
        '"asked_at" timestamptz null, ' +
        '"asked_via" text check ("asked_via" in (\'whatsapp\', \'copy\', \'email\')) null, ' +
        '"reminded_at" timestamptz null, ' +
        '"skipped_at" timestamptz null, ' +
        '"used_at" timestamptz null, ' +
        '"created_at" timestamptz not null default now(), ' +
        '"updated_at" timestamptz not null default now(), ' +
        '"deleted_at" timestamptz null, ' +
        'constraint "review_request_pkey" primary key ("id"));',
    )
    this.addSql(
      'create unique index if not exists "IDX_review_request_order_id" on "review_request" ("order_id") where "deleted_at" is null;',
    )
    this.addSql(
      'create unique index if not exists "IDX_review_request_token" on "review_request" ("token") where "deleted_at" is null;',
    )
    this.addSql(
      'create index if not exists "IDX_review_request_deleted_at" on "review_request" ("deleted_at") where "deleted_at" is null;',
    )

    this.addSql(
      'create table if not exists "review" (' +
        '"id" text not null, ' +
        '"order_id" text not null, ' +
        '"request_id" text not null, ' +
        '"customer_id" text not null, ' +
        '"words" text null, ' +
        '"words_points" integer not null default 0, ' +
        '"consent_website" boolean not null default false, ' +
        '"consent_stories" boolean not null default false, ' +
        '"display_name" text not null, ' +
        '"points_taken_back" integer not null default 0, ' +
        '"created_at" timestamptz not null default now(), ' +
        '"updated_at" timestamptz not null default now(), ' +
        '"deleted_at" timestamptz null, ' +
        'constraint "review_pkey" primary key ("id"));',
    )
    this.addSql(
      'create unique index if not exists "IDX_review_order_id" on "review" ("order_id") where "deleted_at" is null;',
    )
    this.addSql(
      'create index if not exists "IDX_review_deleted_at" on "review" ("deleted_at") where "deleted_at" is null;',
    )

    this.addSql(
      'create table if not exists "review_photo" (' +
        '"id" text not null, ' +
        '"review_id" text not null, ' +
        '"product_id" text not null, ' +
        '"product_title" text not null, ' +
        '"photo_key" text not null, ' +
        '"status" text check ("status" in (\'pending\', \'approved\', \'rejected\')) not null default \'pending\', ' +
        '"points" integer not null default 0, ' +
        '"decided_at" timestamptz null, ' +
        '"created_at" timestamptz not null default now(), ' +
        '"updated_at" timestamptz not null default now(), ' +
        '"deleted_at" timestamptz null, ' +
        'constraint "review_photo_pkey" primary key ("id"));',
    )
    this.addSql(
      'create unique index if not exists "IDX_review_photo_review_id_product_id" on "review_photo" ("review_id", "product_id") where "deleted_at" is null;',
    )
    this.addSql(
      'create index if not exists "IDX_review_photo_deleted_at" on "review_photo" ("deleted_at") where "deleted_at" is null;',
    )
  }

  async down(): Promise<void> {
    this.addSql('drop table if exists "review_photo" cascade;')
    this.addSql('drop table if exists "review" cascade;')
    this.addSql('drop table if exists "review_request" cascade;')
  }
}
