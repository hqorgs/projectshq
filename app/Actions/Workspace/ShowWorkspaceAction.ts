import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import process from 'node:process'
import { getWorkspaceConnection } from '../../Services/GitHub/sync'
import { currentUser, ensureUserWorkspace, jsonResponse, resolveUserTeamContext } from '../../Support/access'
import { decryptSecret, maskSecret } from '../../Support/crypto'
import { publicRepo, safeJsonArray } from '../../Support/presenters'

interface CountRow {
  board_id: number
  priority: string
  total: number
  open: number
  started: number
  synced: number
}

function summarizeCards(countRows: CountRow[]) {
  const boards = new Map<number, { total: number, open: number }>()
  const priorities = new Map<string, number>()
  let total = 0
  let open = 0
  let started = 0
  let synced = 0
  for (const row of countRows) {
    const board = boards.get(Number(row.board_id)) ?? { total: 0, open: 0 }
    board.total += Number(row.total)
    board.open += Number(row.open)
    boards.set(Number(row.board_id), board)
    if (Number(row.open))
      priorities.set(row.priority, (priorities.get(row.priority) ?? 0) + Number(row.open))
    total += Number(row.total)
    open += Number(row.open)
    started += Number(row.started)
    synced += Number(row.synced)
  }
  return { boards, priorities, total, open, started, synced }
}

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
    const [boardRows, activities, conn, countRows, repoRows] = await Promise.all([
      db.unsafe(
        'SELECT * FROM boards WHERE workspace_id = ? AND is_archived = 0 ORDER BY position ASC, id ASC',
        [workspace.id],
      ) as unknown as Promise<any[]>,
      db.unsafe(
        'SELECT * FROM activity_logs WHERE workspace_id = ? ORDER BY id DESC LIMIT 25',
        [workspace.id],
      ) as unknown as Promise<any[]>,
      getWorkspaceConnection(workspace.id),
      // One pass over the cards answers the board counts, the totals and the priorities.
      db.unsafe(
        `SELECT c.board_id, c.priority,
                COUNT(*) AS total,
                SUM(CASE WHEN ${openSql} THEN 1 ELSE 0 END) AS open,
                SUM(CASE WHEN ${startedSql} AND ${openSql} THEN 1 ELSE 0 END) AS started,
                SUM(CASE WHEN c.github_issue_number IS NOT NULL THEN 1 ELSE 0 END) AS synced
           FROM cards c
           JOIN boards b ON b.id = c.board_id
           JOIN board_columns col ON col.id = c.column_id
          WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0
          GROUP BY c.board_id, c.priority`,
        [workspace.id],
      ) as unknown as Promise<CountRow[]>,
      db.unsafe(
        `SELECT r.* FROM github_repos r
         JOIN github_connections gc ON gc.id = r.connection_id
         WHERE gc.workspace_id = ?
         ORDER BY r.sync_enabled DESC, r.open_issues_count DESC, r.full_name ASC`,
        [workspace.id],
      ) as unknown as Promise<any[]>,
    ])

    const counts = summarizeCards(countRows ?? [])
    const boards = (boardRows ?? []).map(board => ({
      ...board,
      card_count: counts.boards.get(Number(board.id))?.total ?? 0,
      open_count: counts.boards.get(Number(board.id))?.open ?? 0,
    }))

    const repos = conn ? (repoRows ?? []).filter(r => Number(r.connection_id) === Number(conn.id)) : []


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
        totalCards: counts.total,
        doneCards: counts.total - counts.open,
        openCards: counts.open,
        inProgressCards: counts.started,
        urgentOpen: counts.priorities.get('urgent') ?? 0,
        githubSyncedCards: counts.synced,
        syncedReposCount: repos.filter(r => Boolean(r.sync_enabled)).length,
        totalReposCount: repos.length,
      },
      priorityBreakdown: [...counts.priorities].sort().map(([priority, count]) => ({ priority, count })),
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
