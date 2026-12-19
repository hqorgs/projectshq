import { db } from '@stacksjs/database'

// The new indexes must never pick a winner between unrelated existing records.
// Check before applying schema changes, including upgrades from the original sync.
export default async () => {
  const checks = [
    ['duplicate team workspaces', 'SELECT team_id FROM workspaces WHERE team_id IS NOT NULL GROUP BY team_id HAVING COUNT(*) > 1'],
    ['duplicate personal workspaces', 'SELECT owner_id FROM workspaces WHERE team_id IS NULL GROUP BY owner_id HAVING COUNT(*) > 1'],
    ['duplicate local card keys', 'SELECT board_id FROM cards WHERE github_issue_number IS NULL GROUP BY board_id, card_key HAVING COUNT(*) > 1'],
    ['duplicate remote comments', 'SELECT card_id FROM card_comments WHERE github_comment_id IS NOT NULL GROUP BY card_id, github_comment_id HAVING COUNT(*) > 1'],
    ['duplicate GitHub connections', 'SELECT workspace_id FROM github_connections GROUP BY workspace_id HAVING COUNT(*) > 1'],
    ['duplicate repository mappings', 'SELECT connection_id FROM github_repos GROUP BY connection_id, github_repo_id HAVING COUNT(*) > 1'],
    ['multiple active sprints', "SELECT board_id FROM sprints WHERE status = 'active' GROUP BY board_id HAVING COUNT(*) > 1"],
    ['mismatched card destination', `SELECT c.id FROM cards c LEFT JOIN board_columns col ON col.id = c.column_id AND col.board_id = c.board_id
      LEFT JOIN sprints s ON s.id = c.sprint_id AND s.board_id = c.board_id
      WHERE col.id IS NULL OR (c.sprint_id IS NOT NULL AND s.id IS NULL)`],
    ['duplicate linked issues', `SELECT b.workspace_id FROM cards c JOIN boards b ON b.id = c.board_id WHERE c.github_issue_number IS NOT NULL
      GROUP BY b.workspace_id, lower(c.github_repo), c.github_issue_number HAVING COUNT(*) > 1`],
  ] as const
  for (const [reason, query] of checks) {
    const rows = await db.unsafe(query + ' LIMIT 1') as unknown as Record<string, number>[]
    if (rows.length)
      throw new Error(`Review ${reason} before upgrading ProjectsHQ. First affected record: ${JSON.stringify(rows[0])}`)
  }
}
