import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, ensureUserWorkspace, inferStateCategory, jsonResponse } from '../../Support/access'
import { hydrateCardCounts } from '../../Support/board-data'
import { first } from '../../Support/cards'
import { formatCard } from '../../Support/presenters'

export default new Action({
  name: 'ListMyIssuesAction',
  description: 'GET /me/issues',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const tab = (new URL(request.url, 'http://localhost').searchParams.get('tab') || 'assigned').toLowerCase()
    const closedSql = `(col.state_category IN ('completed', 'canceled') OR (col.state_category IS NULL AND col.github_state_mapping = 'closed'))`
    const openSql = `NOT ${closedSql}`
    let extra = `AND c.assignee_user_id = ? AND ${openSql}`
    const params: unknown[] = [workspace.id]

    if (tab === 'assigned') {
      params.push(user.id)
    }
    else if (tab === 'completed') {
      extra = `AND c.assignee_user_id = ? AND ${closedSql}`
      params.push(user.id)
    }
    else if (tab === 'unassigned') {
      extra = `AND c.assignee_user_id IS NULL AND ${openSql}`
    }
    else if (tab === 'created') {
      extra = `AND EXISTS (SELECT 1 FROM activity_logs al WHERE al.card_id = c.id AND al.action = 'card.created' AND (al.actor_user_id = ? OR (al.actor_user_id IS NULL AND LOWER(al.actor_name) = LOWER(?))))`
      params.push(user.id, user.name || '')
    }
    else if (tab === 'activity') {
      extra = `AND (c.assignee_user_id = ? OR EXISTS (SELECT 1 FROM activity_logs al WHERE al.card_id = c.id AND (al.actor_user_id = ? OR (al.actor_user_id IS NULL AND LOWER(al.actor_name) = LOWER(?)))))`
      params.push(user.id, user.id, user.name || '')
    }
    else {
      extra = 'AND c.assignee_user_id = ?'
      params.push(user.id)
    }

    const [found, countRow] = await Promise.all([
      db.unsafe(
        `SELECT c.id, c.board_id, c.column_id, c.sprint_id, c.parent_card_id, c.card_key, c.title,
                substr(c.description, 1, 240) AS description, c.priority, c.card_type, c.position,
                c.story_points, c.due_date, c.completed_at, c.assignee_name, c.assignee_avatar,
                c.assignee_user_id, c.labels_json, c.cover_color, c.is_archived, c.github_repo,
                c.github_issue_number, c.github_url, c.github_state, c.github_is_pr,
                c.github_pr_number, c.github_pr_url, c.github_pr_state, c.github_branch,
                c.github_assignee, c.github_sync_status, c.github_sync_error, c.github_synced_at,
                c.revision, c.created_at, c.updated_at,
                b.name AS board_name, b.key_prefix AS board_key_prefix, col.name AS column_name, col.color AS column_color,
                col.state_category AS column_state_category, col.github_state_mapping
         FROM cards c
         JOIN boards b ON b.id = c.board_id
         LEFT JOIN board_columns col ON col.id = c.column_id
         WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0 AND b.member_user_id IS NULL ${extra}
         ORDER BY CASE c.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, c.updated_at DESC
         LIMIT 120`,
        params,
      ) as unknown as Promise<any[]>,
      first<{ assigned: number, created: number, activity: number, completed: number, unassigned: number }>(
        `WITH user_activity AS (
           SELECT card_id, MAX(CASE WHEN action = 'card.created' THEN 1 ELSE 0 END) AS is_created
           FROM activity_logs
           WHERE workspace_id = ?
             AND card_id IS NOT NULL
             AND (actor_user_id = ? OR (actor_user_id IS NULL AND LOWER(actor_name) = LOWER(?)))
           GROUP BY card_id
         )
         SELECT
           SUM(CASE WHEN c.assignee_user_id = ? AND ${openSql} THEN 1 ELSE 0 END) AS assigned,
           SUM(CASE WHEN c.assignee_user_id = ? AND ${closedSql} THEN 1 ELSE 0 END) AS completed,
           SUM(CASE WHEN c.assignee_user_id IS NULL AND ${openSql} THEN 1 ELSE 0 END) AS unassigned,
           SUM(CASE WHEN ua.is_created = 1 THEN 1 ELSE 0 END) AS created,
           SUM(CASE WHEN c.assignee_user_id = ? OR ua.card_id IS NOT NULL THEN 1 ELSE 0 END) AS activity
         FROM cards c
         JOIN boards b ON b.id = c.board_id
         LEFT JOIN board_columns col ON col.id = c.column_id
         LEFT JOIN user_activity ua ON ua.card_id = c.id
         WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0 AND b.member_user_id IS NULL`,
        [workspace.id, user.id, user.name || '', user.id, user.id, user.id, workspace.id],
      ),
    ])
    const { checklistMap, commentMap, subIssueMap, blockedByMap } = await hydrateCardCounts((found ?? []).map(r => Number(r.id)))
    const hydrated = (found ?? []).map(r => ({
      ...formatCard(r, checklistMap.get(Number(r.id)), commentMap.get(Number(r.id)) ?? 0, {
        compact: true,
        subIssues: subIssueMap.get(Number(r.id)),
        blockedByCount: blockedByMap.get(Number(r.id)) ?? 0,
      }),
      board_name: r.board_name,
      board_key_prefix: r.board_key_prefix,
      column_name: r.column_name,
      column_color: r.column_color,
      column_state_category: inferStateCategory(r.column_name || '', r.github_state_mapping, r.column_state_category),
    }))
    return jsonResponse({
      tab,
      issues: hydrated,
      counts: {
        assigned: Number(countRow?.assigned || 0),
        created: Number(countRow?.created || 0),
        activity: Number(countRow?.activity || 0),
        completed: Number(countRow?.completed || 0),
        unassigned: Number(countRow?.unassigned || 0),
      },
    })
  },
})
