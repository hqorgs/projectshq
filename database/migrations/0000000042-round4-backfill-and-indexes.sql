-- Wave I1: Backfill board_columns.state_category and add hot composite/partial indexes.

UPDATE "board_columns"
SET "state_category" = CASE
  WHEN LOWER(name) LIKE '%cancel%' OR LOWER(name) LIKE '%duplicate%' OR LOWER(name) LIKE '%wont%' THEN 'canceled'
  WHEN github_state_mapping = 'closed' OR LOWER(name) LIKE '%done%' OR LOWER(name) LIKE '%complete%' OR LOWER(name) LIKE '%closed%' OR LOWER(name) LIKE '%shipped%' THEN 'completed'
  WHEN LOWER(name) LIKE '%triage%' OR LOWER(name) LIKE '%inbox%' THEN 'triage'
  WHEN LOWER(name) LIKE '%backlog%' OR LOWER(name) LIKE '%icebox%' THEN 'backlog'
  WHEN LOWER(name) LIKE '%progress%' OR LOWER(name) LIKE '%review%' OR LOWER(name) LIKE '%doing%' OR LOWER(name) LIKE '%testing%' OR LOWER(name) LIKE '%qa%' THEN 'started'
  ELSE 'unstarted'
END
WHERE "state_category" IS NULL;

CREATE INDEX IF NOT EXISTS "activity_logs_ws_id_idx"
  ON "activity_logs" ("workspace_id", "id" DESC);

CREATE INDEX IF NOT EXISTS "activity_logs_card_id_idx"
  ON "activity_logs" ("card_id", "id" DESC);

CREATE INDEX IF NOT EXISTS "cards_parent_card_id_idx"
  ON "cards" ("parent_card_id") WHERE "parent_card_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "cards_board_active_pos_idx"
  ON "cards" ("board_id", "is_archived", "position", "id" DESC);

CREATE INDEX IF NOT EXISTS "cards_board_active_col_idx"
  ON "cards" ("board_id", "is_archived", "column_id");

CREATE INDEX IF NOT EXISTS "cards_assignee_active_idx"
  ON "cards" ("assignee_user_id", "is_archived") WHERE "assignee_user_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "cards_sprint_active_idx"
  ON "cards" ("sprint_id", "is_archived") WHERE "sprint_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "cards_github_pr_idx"
  ON "cards" ("github_pr_number") WHERE "github_pr_number" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "boards_ws_active_pos_idx"
  ON "boards" ("workspace_id", "is_archived", "position", "id");

CREATE INDEX IF NOT EXISTS "card_comments_card_order_idx"
  ON "card_comments" ("card_id", "id");
