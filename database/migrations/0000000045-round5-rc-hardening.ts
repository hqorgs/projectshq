import { db } from '@stacksjs/database'

export default async () => {
  const cols = (await db.unsafe('PRAGMA table_info("activity_logs")')) as unknown as Array<{ name: string }>
  const hasActorUserId = Array.isArray(cols) && cols.some(c => c.name === 'actor_user_id')
  if (!hasActorUserId)
    await db.unsafe('ALTER TABLE "activity_logs" ADD COLUMN "actor_user_id" INTEGER')

  await db.unsafe(`CREATE INDEX IF NOT EXISTS "activity_logs_ws_actor_idx"
    ON "activity_logs" ("workspace_id", "actor_user_id", "id" DESC)`)

  await db.unsafe(`CREATE TABLE IF NOT EXISTS "workspace_webhook_deliveries" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "webhook_id" INTEGER NOT NULL,
    "workspace_id" INTEGER NOT NULL,
    "event_type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "http_status" INTEGER,
    "error" TEXT,
    "delivered_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`)

  await db.unsafe(`CREATE INDEX IF NOT EXISTS "workspace_webhook_deliveries_hook_idx"
    ON "workspace_webhook_deliveries" ("webhook_id", "id" DESC)`)

  await db.unsafe('DROP TRIGGER IF EXISTS "cards_fts_au"')
  await db.unsafe(`CREATE TRIGGER IF NOT EXISTS "cards_fts_au"
    AFTER UPDATE OF card_key, title, description, labels_json ON "cards" BEGIN
    INSERT INTO "cards_fts"("cards_fts", rowid, card_key, title, description, labels_json)
    VALUES ('delete', old.id, COALESCE(old.card_key, ''), COALESCE(old.title, ''), COALESCE(old.description, ''), COALESCE(old.labels_json, ''));
    INSERT INTO "cards_fts"(rowid, card_key, title, description, labels_json)
    VALUES (new.id, COALESCE(new.card_key, ''), COALESCE(new.title, ''), COALESCE(new.description, ''), COALESCE(new.labels_json, ''));
  END`)

  try {
    await db.unsafe(`INSERT INTO "cards_fts"("cards_fts") VALUES ('rebuild')`)
  }
  catch {}
}
