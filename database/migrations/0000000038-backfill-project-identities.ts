import { db } from '@stacksjs/database'

// Only stable member slugs and unique roster matches can be carried forward.
// Never infer a GitHub identity from a similarly named teammate.
export default async () => {
  await db.unsafe(`UPDATE boards AS b SET member_user_id = u.id
    FROM workspaces w JOIN users u ON (w.team_id IS NULL AND u.id = w.owner_id)
      OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = w.team_id AND tm.user_id = u.id)
    WHERE b.workspace_id = w.id AND b.slug = 'member-' || u.id AND b.member_user_id IS NULL`)
  await db.unsafe(`WITH matches AS (
      SELECT c.id, MIN(u.id) AS user_id FROM cards c JOIN boards b ON b.id = c.board_id
      JOIN workspaces w ON w.id = b.workspace_id JOIN users u
        ON (w.team_id IS NULL AND w.owner_id = u.id) OR EXISTS (
          SELECT 1 FROM team_members tm WHERE tm.team_id = w.team_id AND tm.user_id = u.id AND tm.status = 'active')
      WHERE c.github_issue_number IS NULL AND c.assignee_user_id IS NULL AND
        lower(trim(c.assignee_name)) IN (lower(trim(u.name)), lower(trim(u.email)))
      GROUP BY c.id HAVING COUNT(*) = 1
    ) UPDATE cards SET assignee_user_id = matches.user_id FROM matches WHERE cards.id = matches.id`)
  await db.unsafe(`UPDATE cards AS c SET github_workspace_id = b.workspace_id,
      github_repo_id = r.github_repo_id, github_assignee = c.assignee_name
    FROM boards b JOIN github_connections gc ON gc.workspace_id = b.workspace_id
    JOIN github_repos r ON r.connection_id = gc.id
    WHERE c.board_id = b.id AND c.github_repo = r.full_name COLLATE NOCASE AND c.github_issue_number IS NOT NULL`)
}
