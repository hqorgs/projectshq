import { db } from '@stacksjs/database'

export default async () => {
  await db.unsafe(`CREATE VIRTUAL TABLE IF NOT EXISTS "cards_fts" USING fts5(
    card_key,
    title,
    description,
    labels_json,
    content='cards',
    content_rowid='id',
    tokenize='unicode61'
  )`)

  await db.unsafe(`CREATE TRIGGER IF NOT EXISTS "cards_fts_ai" AFTER INSERT ON "cards" BEGIN
    INSERT INTO "cards_fts"(rowid, card_key, title, description, labels_json)
    VALUES (new.id, COALESCE(new.card_key, ''), COALESCE(new.title, ''), COALESCE(new.description, ''), COALESCE(new.labels_json, ''));
  END`)

  await db.unsafe(`CREATE TRIGGER IF NOT EXISTS "cards_fts_ad" AFTER DELETE ON "cards" BEGIN
    INSERT INTO "cards_fts"("cards_fts", rowid, card_key, title, description, labels_json)
    VALUES ('delete', old.id, COALESCE(old.card_key, ''), COALESCE(old.title, ''), COALESCE(old.description, ''), COALESCE(old.labels_json, ''));
  END`)

  await db.unsafe(`CREATE TRIGGER IF NOT EXISTS "cards_fts_au" AFTER UPDATE ON "cards" BEGIN
    INSERT INTO "cards_fts"("cards_fts", rowid, card_key, title, description, labels_json)
    VALUES ('delete', old.id, COALESCE(old.card_key, ''), COALESCE(old.title, ''), COALESCE(old.description, ''), COALESCE(old.labels_json, ''));
    INSERT INTO "cards_fts"(rowid, card_key, title, description, labels_json)
    VALUES (new.id, COALESCE(new.card_key, ''), COALESCE(new.title, ''), COALESCE(new.description, ''), COALESCE(new.labels_json, ''));
  END`)

  await db.unsafe(`INSERT INTO "cards_fts"(rowid, card_key, title, description, labels_json)
    SELECT id, COALESCE(card_key, ''), COALESCE(title, ''), COALESCE(description, ''), COALESCE(labels_json, '')
    FROM "cards"`)
}
