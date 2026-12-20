-- Wave G1: Canonical workflow state categories, completion timestamps,
-- parent/child sub-issues, issue relations, linked PR metadata,
-- workspace labels catalog, board templates, comment reactions, and GitHub milestones.

ALTER TABLE "board_columns" ADD COLUMN "state_category" TEXT;

ALTER TABLE "cards" ADD COLUMN "completed_at" TEXT;
ALTER TABLE "cards" ADD COLUMN "parent_card_id" INTEGER;
ALTER TABLE "cards" ADD COLUMN "github_pr_number" INTEGER;
ALTER TABLE "cards" ADD COLUMN "github_pr_url" TEXT;
ALTER TABLE "cards" ADD COLUMN "github_pr_state" TEXT;
ALTER TABLE "cards" ADD COLUMN "github_branch" TEXT;

ALTER TABLE "sprints" ADD COLUMN "github_milestone_number" INTEGER;

CREATE TABLE IF NOT EXISTS "card_relations" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "source_card_id" INTEGER NOT NULL,
  "target_card_id" INTEGER NOT NULL,
  "relation_type" TEXT NOT NULL,
  "created_by" INTEGER,
  "created_at" TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "card_relations_unique_idx"
  ON "card_relations" ("source_card_id", "target_card_id", "relation_type");

CREATE INDEX IF NOT EXISTS "card_relations_target_idx"
  ON "card_relations" ("target_card_id");

CREATE TABLE IF NOT EXISTS "workspace_labels" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "workspace_id" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "color" TEXT NOT NULL DEFAULT '#5e6ad2',
  "description" TEXT,
  "created_at" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "workspace_labels_ws_name_idx"
  ON "workspace_labels" ("workspace_id", "name" COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS "board_templates" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "board_id" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "title_prefix" TEXT,
  "description" TEXT,
  "default_priority" TEXT NOT NULL DEFAULT 'medium',
  "default_card_type" TEXT NOT NULL DEFAULT 'task',
  "labels_json" TEXT NOT NULL DEFAULT '[]',
  "checklist_json" TEXT NOT NULL DEFAULT '[]',
  "created_by" INTEGER,
  "created_at" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS "board_templates_board_idx"
  ON "board_templates" ("board_id");

CREATE TABLE IF NOT EXISTS "card_comment_reactions" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "comment_id" INTEGER NOT NULL,
  "user_id" INTEGER NOT NULL,
  "emoji" TEXT NOT NULL,
  "created_at" TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "card_comment_reactions_unique_idx"
  ON "card_comment_reactions" ("comment_id", "user_id", "emoji");
