import { db } from '@stacksjs/database'
import { currentUser, findOwnedBoard, findOwnedSprint, jsonResponse, readJsonBody } from './access'
import { first, invalid, validDate } from './cards'
import { publishWorkspaceEvent } from './events'

export async function createSprint(request: any) {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const board = await findOwnedBoard(user, Number(request.params?.boardId))
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)
  const body = await readJsonBody(request)
  const name = String(body.name || '').trim().slice(0, 120)
  if (!name)
    return invalid('name', 'Sprint name is required.')
  if (body.status != null && !['planned', 'active'].includes(body.status))
    return invalid('status', 'Create a planned or active sprint.')
  const now = new Date().toISOString()
  const start = body.start_date || (body.status === 'active' ? now.slice(0, 10) : null)
  if (!validDate(start))
    return invalid('start_date', 'Enter a valid start date.')
  if (!validDate(body.end_date) || (start && body.end_date && body.end_date < start))
    return invalid('end_date', 'Enter an end date on or after the start date.')
  return db.transaction(async () => {
    if (body.status === 'active' && await activeSprint(board.id))
      return conflict('Complete the current sprint first.')
    const sprint = await first(`INSERT INTO sprints (board_id, name, goal, status, start_date, end_date, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`, [board.id, name, String(body.goal || '').slice(0, 500) || null, body.status || 'planned', start, body.end_date || null, now, now])
    publishWorkspaceEvent({ type: 'sprint.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ sprint }, 201)
  })
}

function conflict(error: string) {
  return jsonResponse({ error }, 409)
}

function activeSprint(boardId: number) {
  return first("SELECT id FROM sprints WHERE board_id = ? AND status = 'active'", [boardId])
}

export async function transitionSprint(request: any, operation: 'start' | 'complete' | 'delete') {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  return db.transaction(async () => {
    const sprint = await findOwnedSprint(user, Number(request.params?.sprintId))
    if (!sprint)
      return jsonResponse({ error: 'Sprint not found' }, 404)
    if (sprint.status === 'completed')
      return conflict('Completed sprints are read-only.')
    const now = new Date().toISOString()
    if (operation === 'delete') {
      if (sprint.status !== 'planned')
        return conflict('Only planned sprints can be deleted.')
      await db.unsafe('UPDATE cards SET sprint_id = NULL, revision = revision + 1 WHERE sprint_id = ?', [sprint.id])
      await db.unsafe('DELETE FROM sprints WHERE id = ?', [sprint.id])
      publishWorkspaceEvent({ type: 'sprint.updated', workspaceId: sprint.workspace_id, boardId: sprint.board_id, actorUserId: user.id, actorName: user.name })
      return jsonResponse({ ok: true })
    }
    if (operation === 'start') {
      if (sprint.status !== 'planned' || await activeSprint(sprint.board_id))
        return conflict('Only one sprint can be active per board.')
      if (!sprint.start_date && sprint.end_date && sprint.end_date < now.slice(0, 10))
        return invalid('end_date', 'The planned end date has passed.')
      const started = await first(`UPDATE sprints SET status = 'active', start_date = COALESCE(start_date, ?),
        updated_at = ? WHERE id = ? RETURNING *`, [now.slice(0, 10), now, sprint.id])
      publishWorkspaceEvent({ type: 'sprint.updated', workspaceId: sprint.workspace_id, boardId: sprint.board_id, actorUserId: user.id, actorName: user.name })
      return jsonResponse({ sprint: started })
    }
    if (sprint.status !== 'active')
      return conflict('Start this sprint before completing it.')
    const body = await readJsonBody(request)
    let rolloverSprintId: number | null = null
    if (body.rollover_sprint_id != null && body.rollover_sprint_id !== '') {
      const targetId = Number(body.rollover_sprint_id)
      if (!Number.isSafeInteger(targetId) || targetId <= 0 || targetId === sprint.id)
        return invalid('rollover_sprint_id', 'Choose a planned cycle on this board for rollover.')
      const nextSprint = await first(
        "SELECT id FROM sprints WHERE id = ? AND board_id = ? AND status = 'planned' LIMIT 1",
        [targetId, sprint.board_id],
      )
      if (!nextSprint)
        return invalid('rollover_sprint_id', 'Rollover target must be a planned cycle on the same board.')
      rolloverSprintId = Number(nextSprint.id)
    }
    const totals = await first(`SELECT COUNT(*) AS committed, COALESCE(SUM(c.story_points),0) AS points,
      COUNT(CASE WHEN col.state_category IN ('completed', 'canceled') OR col.github_state_mapping = 'closed' THEN 1 END) AS delivered,
      COALESCE(SUM(CASE WHEN col.state_category IN ('completed', 'canceled') OR col.github_state_mapping = 'closed' THEN c.story_points END),0) AS done
      FROM cards c JOIN board_columns col ON col.id = c.column_id
      WHERE c.sprint_id = ? AND c.board_id = ? AND c.is_archived = 0`, [sprint.id, sprint.board_id])
    const completed = await first(`UPDATE sprints SET status = 'completed', end_date = COALESCE(end_date, ?),
      committed_cards = ?, delivered_cards = ?, carried_cards = ?, committed_points = ?, delivered_points = ?, carried_points = ?, updated_at = ?
      WHERE id = ? RETURNING *`, [now.slice(0, 10), totals.committed, totals.delivered, totals.committed - totals.delivered,
      totals.points, totals.done, totals.points - totals.done, now, sprint.id])
    await db.unsafe(`UPDATE cards SET sprint_id = ?, updated_at = ?, revision = revision + 1
      WHERE sprint_id = ? AND board_id = ? AND column_id IN
      (SELECT id FROM board_columns WHERE board_id = ? AND COALESCE(state_category, CASE WHEN github_state_mapping = 'closed' THEN 'completed' ELSE 'unstarted' END) NOT IN ('completed', 'canceled'))`,
    [rolloverSprintId, now, sprint.id, sprint.board_id, sprint.board_id])
    publishWorkspaceEvent({ type: 'sprint.updated', workspaceId: sprint.workspace_id, boardId: sprint.board_id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ sprint: completed, rollover_sprint_id: rolloverSprintId })
  })
}
