import { db } from '@stacksjs/database'

// Add the declared belongsTo('User') foreign key on magic_link_tokens for
// databases migrated before Stacks emitted REFERENCES on nullable belongsTo.
// Safe to run on both existing and fresh databases.
export default async () => {
  const existing = (await db.unsafe('PRAGMA foreign_key_list("magic_link_tokens")')) as unknown as Array<{
    from?: string
    table?: string
  }>
  if (Array.isArray(existing) && existing.some(fk => fk.from === 'user_id' && fk.table === 'users'))
    return

  await db.unsafe('DROP TABLE IF EXISTS "magic_link_tokens_fk_new"')
  await db.unsafe(`CREATE TABLE "magic_link_tokens_fk_new" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "email" TEXT not null,
    "token" TEXT not null,
    "expires_at" TEXT not null,
    "consumed_at" TEXT,
    "redirect_to" TEXT,
    "site_id" INTEGER,
    "user_id" INTEGER REFERENCES "users"("id"),
    "created_at" TEXT not null default CURRENT_TIMESTAMP,
    "updated_at" TEXT
  )`)
  await db.unsafe(`INSERT INTO "magic_link_tokens_fk_new" (
    "id", "email", "token", "expires_at", "consumed_at", "redirect_to", "site_id", "user_id", "created_at", "updated_at"
  )
  SELECT
    m."id", m."email", m."token", m."expires_at", m."consumed_at", m."redirect_to", m."site_id",
    CASE WHEN u."id" IS NOT NULL THEN m."user_id" ELSE NULL END,
    m."created_at", m."updated_at"
  FROM "magic_link_tokens" m
  LEFT JOIN "users" u ON u."id" = m."user_id"`)
  await db.unsafe('DROP TABLE "magic_link_tokens"')
  await db.unsafe('ALTER TABLE "magic_link_tokens_fk_new" RENAME TO "magic_link_tokens"')
  await db.unsafe('CREATE UNIQUE INDEX IF NOT EXISTS "magic_link_tokens_token_unique" ON "magic_link_tokens" ("token")')
}
