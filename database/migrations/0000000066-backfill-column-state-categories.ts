import { db } from '@stacksjs/database'

// Data only: columns created before `state_category` existed get theirs from their name.
// Columns that already have a category keep it, so running this again changes nothing.
export default async () => {
  await db.unsafe(`UPDATE "board_columns"
    SET "state_category" = CASE
      WHEN LOWER(name) LIKE '%cancel%' OR LOWER(name) LIKE '%duplicate%' OR LOWER(name) LIKE '%wont%' THEN 'canceled'
      WHEN github_state_mapping = 'closed' OR LOWER(name) LIKE '%done%' OR LOWER(name) LIKE '%complete%' OR LOWER(name) LIKE '%closed%' OR LOWER(name) LIKE '%shipped%' THEN 'completed'
      WHEN LOWER(name) LIKE '%triage%' OR LOWER(name) LIKE '%inbox%' THEN 'triage'
      WHEN LOWER(name) LIKE '%backlog%' OR LOWER(name) LIKE '%icebox%' THEN 'backlog'
      WHEN LOWER(name) LIKE '%progress%' OR LOWER(name) LIKE '%review%' OR LOWER(name) LIKE '%doing%' OR LOWER(name) LIKE '%testing%' OR LOWER(name) LIKE '%qa%' THEN 'started'
      ELSE 'unstarted'
    END
    WHERE "state_category" IS NULL`)
}
