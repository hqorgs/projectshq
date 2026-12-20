-- Round 4 Wave K: Linear-grade backend capabilities (Inbox states, Saved Views, Triage snooze, GitHub login/PR reviews/CI, Webhook audit & outbound webhooks, FTS5 search)

CREATE TABLE IF NOT EXISTS "inbox_item_states" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "user_id" INTEGER NOT NULL,
  "workspace_id" INTEGER NOT NULL,
  "activity_log_id" INTEGER NOT NULL,
  "read_at" TEXT,
  "archived_at" TEXT,
  "snoozed_until" TEXT,
  "created_at" TEXT DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "inbox_item_states_user_activity_uidx"
  ON "inbox_item_states" ("user_id", "activity_log_id");

CREATE INDEX IF NOT EXISTS "inbox_item_states_user_ws_idx"
  ON "inbox_item_states" ("user_id", "workspace_id", "archived_at", "snoozed_until");

CREATE TABLE IF NOT EXISTS "saved_views" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "workspace_id" INTEGER NOT NULL,
  "board_id" INTEGER,
  "owner_user_id" INTEGER NOT NULL,
  "is_shared" INTEGER NOT NULL DEFAULT 0,
  "name" TEXT NOT NULL,
  "icon" TEXT,
  "filters_json" TEXT NOT NULL DEFAULT '{}',
  "display_json" TEXT NOT NULL DEFAULT '{}',
  "position" INTEGER NOT NULL DEFAULT 0,
  "created_at" TEXT DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "saved_views_ws_owner_idx"
  ON "saved_views" ("workspace_id", "owner_user_id", "is_shared");

ALTER TABLE "cards" ADD COLUMN "snoozed_until" TEXT;
ALTER TABLE "cards" ADD COLUMN "github_pr_review_state" TEXT;
ALTER TABLE "cards" ADD COLUMN "github_ci_status" TEXT;
ALTER TABLE "cards" ADD COLUMN "github_ci_url" TEXT;
ALTER TABLE "users" ADD COLUMN "github_login" TEXT;

CREATE INDEX IF NOT EXISTS "users_github_login_idx"
  ON "users" ("github_login");

CREATE TABLE IF NOT EXISTS "github_webhook_deliveries" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "connection_id" INTEGER,
  "delivery_id" TEXT NOT NULL,
  "event_type" TEXT NOT NULL,
  "repo_full_name" TEXT,
  "status" TEXT NOT NULL DEFAULT 'received',
  "error" TEXT,
  "received_at" TEXT DEFAULT CURRENT_TIMESTAMP,
  "processed_at" TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS "github_webhook_deliveries_delivery_uidx"
  ON "github_webhook_deliveries" ("delivery_id");

CREATE INDEX IF NOT EXISTS "github_webhook_deliveries_conn_idx"
  ON "github_webhook_deliveries" ("connection_id", "id" DESC);

CREATE TABLE IF NOT EXISTS "workspace_webhooks" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "workspace_id" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "secret_encrypted" TEXT NOT NULL,
  "events_json" TEXT NOT NULL DEFAULT '[]',
  "is_enabled" INTEGER NOT NULL DEFAULT 1,
  "last_delivery_status" TEXT,
  "last_delivered_at" TEXT,
  "created_by" INTEGER,
  "created_at" TEXT DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "workspace_webhooks_ws_idx"
  ON "workspace_webhooks" ("workspace_id", "is_enabled");
