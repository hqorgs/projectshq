import { Action } from '@stacksjs/actions/runtime'
import { currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'
import { hydrateCardCounts } from '../../Support/board-data'
import { rows } from '../../Support/cards'
import { formatCard } from '../../Support/presenters'

export default new Action({
  name: 'ListTriageAction',
  description: 'GET /triage',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const now = new Date().toISOString()
    const found = await rows<any>(
      `SELECT c.id, c.board_id, c.column_id, c.sprint_id, c.parent_card_id, c.card_key, c.title,
              substr(c.description, 1, 240) AS description, c.priority, c.card_type, c.position,
              c.story_points, c.due_date, c.completed_at, c.assignee_name, c.assignee_avatar,
              c.assignee_user_id, c.labels_json, c.cover_color, c.is_archived, c.github_repo,
              c.github_issue_number, c.github_url, c.github_state, c.github_is_pr,
              c.github_pr_number, c.github_pr_url, c.github_pr_state, c.github_branch,
              c.github_assignee, c.github_sync_status, c.github_sync_error, c.github_synced_at,
              c.snoozed_until, c.revision, c.created_at, c.updated_at,
              b.name AS board_name, b.key_prefix AS board_key_prefix, col.name AS column_name, col.color AS column_color
         FROM cards c
         JOIN boards b ON b.id = c.board_id AND b.workspace_id = ? AND b.is_archived = 0 AND b.member_user_id IS NULL
         JOIN board_columns col ON col.id = c.column_id
        WHERE c.is_archived = 0
          AND col.state_category = 'triage'
          AND (c.snoozed_until IS NULL OR c.snoozed_until <= ?)
        ORDER BY c.created_at ASC, c.id ASC
        LIMIT 100`,
      [workspace.id, now],
    )
    const { checklistMap, commentMap, subIssueMap, blockedByMap } = await hydrateCardCounts(found.map(r => Number(r.id)))
    return jsonResponse({
      items: found.map(r => ({
        ...formatCard(r, checklistMap.get(Number(r.id)), commentMap.get(Number(r.id)) ?? 0, {
          compact: true,
          subIssues: subIssueMap.get(Number(r.id)),
          blockedByCount: blockedByMap.get(Number(r.id)) ?? 0,
        }),
        board_name: r.board_name,
        board_key_prefix: r.board_key_prefix,
        column_name: r.column_name,
        column_color: r.column_color,
      })),
    })
  },
})
