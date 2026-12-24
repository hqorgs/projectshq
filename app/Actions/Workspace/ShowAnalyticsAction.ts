import { Action } from '@stacksjs/actions/runtime'
import { currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'
import { first, rows } from '../../Support/cards'

export default new Action({
  name: 'ShowAnalyticsAction',
  description: 'GET /workspace/analytics',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const closedSql = `(col.state_category IN ('completed', 'canceled') OR (col.state_category IS NULL AND col.github_state_mapping = 'closed'))`
    const completedSql = `(col.state_category = 'completed' OR (col.state_category IS NULL AND col.github_state_mapping = 'closed'))`
    const today = new Date().toISOString().slice(0, 10)
    const d7 = new Date(Date.now() - 7 * 86400_000).toISOString()
    const d30 = new Date(Date.now() - 30 * 86400_000).toISOString()
    const [summary, throughput, completedRows] = await Promise.all([
      first<any>(
        `SELECT
           COUNT(*) AS total_cards,
           SUM(CASE WHEN NOT ${closedSql} THEN 1 ELSE 0 END) AS open_cards,
           SUM(CASE WHEN ${completedSql} THEN 1 ELSE 0 END) AS completed_cards,
           SUM(CASE WHEN NOT ${closedSql} AND c.due_date IS NOT NULL AND substr(c.due_date, 1, 10) < ? THEN 1 ELSE 0 END) AS overdue_cards,
           SUM(CASE WHEN NOT ${closedSql} AND c.assignee_user_id IS NULL THEN 1 ELSE 0 END) AS unassigned_cards,
           SUM(CASE WHEN NOT ${closedSql} AND c.priority = 'urgent' THEN 1 ELSE 0 END) AS urgent_open,
           SUM(CASE WHEN NOT ${closedSql} AND c.priority = 'high' THEN 1 ELSE 0 END) AS high_open
         FROM cards c
         JOIN boards b ON b.id = c.board_id
         LEFT JOIN board_columns col ON col.id = c.column_id
         WHERE b.workspace_id = ? AND b.is_archived = 0 AND b.member_user_id IS NULL AND c.is_archived = 0`,
        [today, workspace.id],
      ),
      first<any>(
        `SELECT
           SUM(CASE WHEN c.completed_at >= ? THEN 1 ELSE 0 END) AS completed_7d,
           SUM(CASE WHEN c.completed_at >= ? THEN 1 ELSE 0 END) AS completed_30d,
           SUM(CASE WHEN c.created_at >= ? THEN 1 ELSE 0 END) AS created_7d,
           SUM(CASE WHEN c.created_at >= ? THEN 1 ELSE 0 END) AS created_30d
         FROM cards c
         JOIN boards b ON b.id = c.board_id
         WHERE b.workspace_id = ? AND b.is_archived = 0 AND b.member_user_id IS NULL AND c.is_archived = 0`,
        [d7, d30, d7, d30, workspace.id],
      ),
      rows<{ created_at: string, completed_at: string }>(
        `SELECT c.created_at, c.completed_at
         FROM cards c
         JOIN boards b ON b.id = c.board_id
         WHERE b.workspace_id = ? AND b.is_archived = 0 AND b.member_user_id IS NULL AND c.is_archived = 0
           AND c.completed_at IS NOT NULL AND c.completed_at >= ?
         LIMIT 200`,
        [workspace.id, d30],
      ),
    ])
    const hours = completedRows
      .map(r => (Date.parse(r.completed_at) - Date.parse(r.created_at)) / 3600_000)
      .filter(h => Number.isFinite(h) && h >= 0)
      .sort((a, b) => a - b)
    const medianCycleHours = hours.length ? Math.round(hours[Math.floor(hours.length / 2)]! * 10) / 10 : null
    return jsonResponse({
      workspace_id: workspace.id,
      total_cards: Number(summary?.total_cards || 0),
      open_cards: Number(summary?.open_cards || 0),
      completed_cards: Number(summary?.completed_cards || 0),
      overdue_cards: Number(summary?.overdue_cards || 0),
      unassigned_cards: Number(summary?.unassigned_cards || 0),
      urgent_open: Number(summary?.urgent_open || 0),
      high_open: Number(summary?.high_open || 0),
      completed_7d: Number(throughput?.completed_7d || 0),
      completed_30d: Number(throughput?.completed_30d || 0),
      created_7d: Number(throughput?.created_7d || 0),
      created_30d: Number(throughput?.created_30d || 0),
      median_cycle_hours_30d: medianCycleHours,
    })
  },
})
