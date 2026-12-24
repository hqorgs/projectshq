import { db } from '@stacksjs/database'

// What a model cannot declare: the FTS5 table with its triggers, a case-insensitive
// unique index and an index with a descending key. Every table and column belongs in
// app/Models. Each statement is safe on a database that already has these objects.
export default async () => {
  await db.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "workspace_labels_ws_name_idx"
    ON "workspace_labels" ("workspace_id", "name" COLLATE NOCASE)`)

  await db.unsafe(`CREATE INDEX IF NOT EXISTS "cards_board_active_pos_idx"
    ON "cards" ("board_id", "is_archived", "position", "id" DESC)`)

  await db.unsafe(`CREATE VIRTUAL TABLE IF NOT EXISTS "cards_fts" USING fts5(
    card_key,
    title,
    description,
    labels_json,
    content='cards',
    content_rowid='id',
    tokenize='unicode61'
  )`)

  await db.unsafe('DROP TRIGGER IF EXISTS "cards_fts_ai"')
  await db.unsafe(`CREATE TRIGGER "cards_fts_ai" AFTER INSERT ON "cards" BEGIN
    INSERT INTO "cards_fts"(rowid, card_key, title, description, labels_json)
    VALUES (new.id, COALESCE(new.card_key, ''), COALESCE(new.title, ''), COALESCE(new.description, ''), COALESCE(new.labels_json, ''));
  END`)

  await db.unsafe('DROP TRIGGER IF EXISTS "cards_fts_ad"')
  await db.unsafe(`CREATE TRIGGER "cards_fts_ad" AFTER DELETE ON "cards" BEGIN
    INSERT INTO "cards_fts"("cards_fts", rowid, card_key, title, description, labels_json)
    VALUES ('delete', old.id, COALESCE(old.card_key, ''), COALESCE(old.title, ''), COALESCE(old.description, ''), COALESCE(old.labels_json, ''));
  END`)

  // Only the indexed columns, so moving a card does not rewrite its search entry.
  await db.unsafe('DROP TRIGGER IF EXISTS "cards_fts_au"')
  await db.unsafe(`CREATE TRIGGER "cards_fts_au"
    AFTER UPDATE OF card_key, title, description, labels_json ON "cards" BEGIN
    INSERT INTO "cards_fts"("cards_fts", rowid, card_key, title, description, labels_json)
    VALUES ('delete', old.id, COALESCE(old.card_key, ''), COALESCE(old.title, ''), COALESCE(old.description, ''), COALESCE(old.labels_json, ''));
    INSERT INTO "cards_fts"(rowid, card_key, title, description, labels_json)
    VALUES (new.id, COALESCE(new.card_key, ''), COALESCE(new.title, ''), COALESCE(new.description, ''), COALESCE(new.labels_json, ''));
  END`)

  await db.unsafe(`INSERT INTO "cards_fts"("cards_fts") VALUES ('rebuild')`)
}
