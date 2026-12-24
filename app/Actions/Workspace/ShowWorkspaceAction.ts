import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import process from 'node:process'
import { getWorkspaceConnection } from '../../Services/GitHub/sync'
import { currentUser, ensureUserWorkspace, jsonResponse, resolveUserTeamContext } from '../../Support/access'
import { decryptSecret, maskSecret } from '../../Support/crypto'
import { publicRepo, safeJsonArray } from '../../Support/presenters'

export default new Action({
  name: 'ShowWorkspaceAction',
  description: 'GET /workspace',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const teamContext = await resolveUserTeamContext(user.id, request)
    const workspace = await ensureUserWorkspace(user, request, teamContext)

    const manager = !teamContext.activeTeam || ['owner', 'admin'].includes(teamContext.activeTeam.role)
    const closedSql = `(col.state_category IN ('completed', 'canceled') OR (col.state_category IS NULL AND col.github_state_mapping = 'closed'))`
    const openSql = `NOT ${closedSql}`
    const startedSql = `(col.state_category = 'started' OR (col.state_category IS NULL AND col.slug = 'in-progress'))`
    const [boards, activities, conn, statsRows, priorityRows] = await Promise.all([
      db.unsafe(
        `SELECT b.*,
                (SELECT COUNT(*) FROM cards c WHERE c.board_id = b.id AND c.is_archived = 0) AS card_count,
                (SELECT COUNT(*) FROM cards c
                   JOIN board_columns col ON col.id = c.column_id
                  WHERE c.board_id = b.id AND c.is_archived = 0 AND ${openSql}) AS open_count
           FROM boards b
          WHERE b.workspace_id = ? AND b.is_archived = 0
          ORDER BY b.position ASC, b.id ASC`,
        [workspace.id],
      ) as unknown as Promise<any[]>,
      db.unsafe(
        'SELECT * FROM activity_logs WHERE workspace_id = ? ORDER BY id DESC LIMIT 25',
        [workspace.id],
      ) as unknown as Promise<any[]>,
      getWorkspaceConnection(workspace.id),
      db.unsafe(
        `SELECT
           COUNT(*) AS total_cards,
           SUM(CASE WHEN ${closedSql} THEN 1 ELSE 0 END) AS done_cards,
           SUM(CASE WHEN ${startedSql} AND ${openSql} THEN 1 ELSE 0 END) AS in_progress_cards,
           SUM(CASE WHEN c.priority = 'urgent' AND ${openSql} THEN 1 ELSE 0 END) AS urgent_open,
           SUM(CASE WHEN c.github_issue_number IS NOT NULL THEN 1 ELSE 0 END) AS github_synced_cards
         FROM cards c
         JOIN boards b ON b.id = c.board_id
         JOIN board_columns col ON col.id = c.column_id
        WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0`,
        [workspace.id],
      ) as unknown as Promise<any[]>,
      db.unsafe(
        `SELECT c.priority, COUNT(*) AS count
           FROM cards c
           JOIN boards b ON b.id = c.board_id
           JOIN board_columns col ON col.id = c.column_id
          WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0 AND ${openSql}
          GROUP BY c.priority`,
        [workspace.id],
      ) as unknown as Promise<Array<{ priority: string, count: number }>>,
    ])

    const repos = conn
      ? (((await db.unsafe(
          'SELECT * FROM github_repos WHERE connection_id = ? ORDER BY sync_enabled DESC, open_issues_count DESC, full_name ASC',
          [conn.id],
        )) as unknown as any[]) ?? [])
      : []

    const statsRow = (statsRows ?? [])[0] ?? {}

    return jsonResponse({
      user: {
        ...user,
        avatar: user.avatar || conn?.account_avatar || null,
      },
      workspace,
      team: teamContext.activeTeam,
      teams: teamContext.teams,
      boards,
      activities,
      stats: {
        totalCards: Number(statsRow.total_cards || 0),
        doneCards: Number(statsRow.done_cards || 0),
        openCards: Math.max(0, Number(statsRow.total_cards || 0) - Number(statsRow.done_cards || 0)),
        inProgressCards: Number(statsRow.in_progress_cards || 0),
        urgentOpen: Number(statsRow.urgent_open || 0),
        githubSyncedCards: Number(statsRow.github_synced_cards || 0),
        syncedReposCount: repos.filter(r => Boolean(r.sync_enabled)).length,
        totalReposCount: repos.length,
      },
      priorityBreakdown: priorityRows,
      github: conn
        ? {
            connected: true,
            id: conn.id,
            account_login: conn.account_login,
            account_avatar: conn.account_avatar,
            token_preview: manager ? maskSecret(decryptSecret(conn.access_token)) : undefined,
            token_scopes: conn.token_scopes,
            watched_orgs: safeJsonArray(conn.watched_orgs_json),
            auto_sync_enabled: Boolean(conn.auto_sync_enabled),
            auto_push_enabled: Boolean(conn.auto_push_enabled),
            sync_interval_minutes: conn.sync_interval_minutes,
            webhook_configured: Boolean(conn.webhook_secret),
            sync_prs: Boolean(conn.sync_prs),
            last_synced_at: conn.last_synced_at,
            last_sync_status: conn.last_sync_status,
            last_sync_summary: conn.last_sync_summary,
            has_env_token: Boolean(manager && process.env.GITHUB_TOKEN && process.env.PROJECTSHQ_GITHUB_WORKSPACE === workspace.slug),
            repos: repos.map(publicRepo),
          }
        : {
            connected: false,
            has_env_token: Boolean(manager && process.env.GITHUB_TOKEN && process.env.PROJECTSHQ_GITHUB_WORKSPACE === workspace.slug),
            repos: [],
          },
    })
  },
})
