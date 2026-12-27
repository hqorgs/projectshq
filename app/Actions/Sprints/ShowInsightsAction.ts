import { Action } from '@stacksjs/actions/runtime'
import { currentUser, findOwnedBoard, isCompletedColumn, jsonResponse } from '../../Support/access'
import { first, rows } from '../../Support/cards'

export default new Action({
  name: 'ShowInsightsAction',
  description: 'GET /sprints/:sprintId/insights',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const sprint = await first('SELECT * FROM sprints WHERE id = ?', [Number(request.params?.sprintId)])
    if (!sprint || !await findOwnedBoard(user, sprint.board_id))
      return jsonResponse({ error: 'Sprint not found' }, 404)

    const [found, blockedRow] = await Promise.all([
      rows<any>(
        `SELECT c.id, c.story_points, c.assignee_user_id, c.created_at, c.completed_at,
                col.state_category, col.github_state_mapping
           FROM cards c
           JOIN board_columns col ON col.id = c.column_id
          WHERE c.board_id = ? AND c.sprint_id = ? AND c.is_archived = 0`,
        [sprint.board_id, sprint.id],
      ),
      first<{ n: number }>(
        `SELECT COUNT(DISTINCT r.target_card_id) AS n
           FROM card_relations r
           JOIN cards target ON target.id = r.target_card_id AND target.board_id = ? AND target.sprint_id = ? AND target.is_archived = 0
           JOIN cards src ON src.id = r.source_card_id AND src.is_archived = 0
           JOIN board_columns scol ON scol.id = src.column_id
          WHERE r.relation_type = 'blocks'
            AND NOT (scol.state_category IN ('completed', 'canceled') OR (scol.state_category IS NULL AND scol.github_state_mapping = 'closed'))`,
        [sprint.board_id, sprint.id],
      ),
    ])
    // Canceled work is neither delivered nor left to do, as in the burndown and a completed cycle.
    const sprintCards = found.filter(c => c.state_category !== 'canceled')
    let totalPoints = 0
    let donePoints = 0
    let doneCards = 0
    let unassignedCards = 0
    const cycleTimesHours: number[] = []

    for (const c of sprintCards) {
      const pts = c.story_points != null ? Number(c.story_points) : 0
      totalPoints += pts
      if (!c.assignee_user_id)
        unassignedCards++
      if (isCompletedColumn(c)) {
        doneCards++
        donePoints += pts

        if (c.completed_at && c.created_at) {
          const diff = (Date.parse(c.completed_at) - Date.parse(c.created_at)) / 3600_000
          if (Number.isFinite(diff) && diff >= 0)
            cycleTimesHours.push(diff)
        }
      }
    }
    const avgCycleTimeHours = cycleTimesHours.length
      ? Math.round((cycleTimesHours.reduce((a, b) => a + b, 0) / cycleTimesHours.length) * 10) / 10
      : null
    return jsonResponse({
      sprint_id: sprint.id,
      total_cards: sprintCards.length,
      done_cards: doneCards,
      total_points: totalPoints,
      done_points: donePoints,
      completion_rate: sprintCards.length ? Math.round((doneCards / sprintCards.length) * 100) : 0,
      unassigned_cards: unassignedCards,
      blocked_cards: Number(blockedRow?.n || 0),
      avg_cycle_time_hours: avgCycleTimeHours,
    })
  },
})
