import { db } from '@stacksjs/database'

export default async () => {
  await db.unsafe(`CREATE TABLE IF NOT EXISTS "teams" (
    "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    "uuid" text,
    "name" text NOT NULL,
    "description" text,
    "member_count" integer DEFAULT 0 NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "created_at" text DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" text
  )`)

  await db.unsafe(`CREATE TABLE IF NOT EXISTS "team_members" (
    "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    "uuid" text,
    "team_id" integer NOT NULL,
    "user_id" integer NOT NULL,
    "role" text DEFAULT 'member' NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "created_at" text DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" text
  )`)
  await db.unsafe('CREATE UNIQUE INDEX IF NOT EXISTS "team_members_team_user_unique" ON "team_members" ("team_id", "user_id")')
  await db.unsafe('CREATE INDEX IF NOT EXISTS "team_members_user_status_index" ON "team_members" ("user_id", "status")')

  await db.unsafe(`CREATE TABLE IF NOT EXISTS "team_invitations" (
    "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    "uuid" text,
    "team_id" integer NOT NULL,
    "email" text NOT NULL,
    "role" text DEFAULT 'member' NOT NULL,
    "token_hash" text NOT NULL,
    "pending_key" text,
    "invited_by_user_id" integer,
    "accepted_by_user_id" integer,
    "status" text DEFAULT 'pending' NOT NULL,
    "delivery_status" text DEFAULT 'queued',
    "expires_at" text,
    "accepted_at" text,
    "revoked_at" text,
    "created_at" text DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" text
  )`)
  await db.unsafe('CREATE UNIQUE INDEX IF NOT EXISTS "team_invitations_token_hash_unique" ON "team_invitations" ("token_hash")')
  await db.unsafe('CREATE UNIQUE INDEX IF NOT EXISTS "team_invitations_pending_key_unique" ON "team_invitations" ("pending_key")')
  await db.unsafe('CREATE INDEX IF NOT EXISTS "team_invitations_team_email_status_index" ON "team_invitations" ("team_id", "email", "status")')

  const cols = ((await db.unsafe('PRAGMA table_info(workspaces)')) as unknown as Array<{ name: string }>) ?? []
  if (!cols.some(c => c.name === 'team_id'))
    await db.unsafe('ALTER TABLE "workspaces" ADD COLUMN "team_id" integer')
  await db.unsafe('CREATE INDEX IF NOT EXISTS "workspaces_team_idx" ON "workspaces" ("team_id")')
}
