import { db } from '@stacksjs/database'
import { currentUser, findOwnedBoard, findOwnedSprint, jsonResponse, readJsonBody, recordActivity } from './access'
import { checkInput } from './action-input'
import { first, invalid } from './cards'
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
  const rawStart = body.start_date != null && body.start_date !== '' ? body.start_date : (body.status === 'active' ? now.slice(0, 10) : null)
  let start: string | null = null
  if (rawStart != null) {
    const startCheck = await checkInput<{ start_date: string }>({ start_date: rawStart }, { start_date: 'IsoDate' })
    if (!startCheck.ok)
      return invalid('start_date', startCheck.message)
    start = startCheck.value.start_date
  }
  let endDate: string | null = null
  if (body.end_date != null && body.end_date !== '') {
    const endCheck = await checkInput<{ end_date: string }>({ end_date: body.end_date }, { end_date: 'IsoDate' })
    if (!endCheck.ok)
      return invalid('end_date', endCheck.message)
    endDate = endCheck.value.end_date
  }
  if (start && endDate && endDate < start)
    return invalid('end_date', 'Enter an end date on or after the start date.')
  const res = await db.transaction(async () => {
    if (body.status === 'active' && await activeSprint(board.id))
      return { response: conflict('Complete the current sprint first.'), created: false }
    const sprint = await first(`INSERT INTO sprints (board_id, name, goal, status, start_date, end_date, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`, [board.id, name, String(body.goal || '').slice(0, 500) || null, body.status || 'planned', start, endDate, now, now])
    return { response: jsonResponse({ sprint }, 201), created: true }
  })
  if (res.created)
    publishWorkspaceEvent({ type: 'sprint.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
  return res.response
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
  const body = operation === 'complete' ? await readJsonBody(request) : {}
  const outcome = await db.transaction(async () => {
    const sprint = await findOwnedSprint(user, Number(request.params?.sprintId))
    if (!sprint)
      return { response: jsonResponse({ error: 'Sprint not found' }, 404), event: null }
    if (sprint.status === 'completed')
      return { response: conflict('Completed sprints are read-only.'), event: null }
    const now = new Date().toISOString()
    if (operation === 'delete') {
      if (sprint.status !== 'planned')
        return { response: conflict('Only planned sprints can be deleted.'), event: null }
      await db.unsafe('UPDATE cards SET sprint_id = NULL, revision = revision + 1 WHERE board_id = ? AND sprint_id = ?', [sprint.board_id, sprint.id])
      await db.unsafe('DELETE FROM sprints WHERE id = ?', [sprint.id])
      return {
        response: jsonResponse({ ok: true }),
        event: { workspaceId: sprint.workspace_id, boardId: sprint.board_id },
      }
    }
    if (operation === 'start') {
      if (sprint.status !== 'planned' || await activeSprint(sprint.board_id))
        return { response: conflict('Only one sprint can be active per board.'), event: null }
      if (!sprint.start_date && sprint.end_date && sprint.end_date < now.slice(0, 10))
        return { response: invalid('end_date', 'The planned end date has passed.'), event: null }
      const started = await first(`UPDATE sprints SET status = 'active', start_date = COALESCE(start_date, ?),
        updated_at = ? WHERE id = ? RETURNING *`, [now.slice(0, 10), now, sprint.id])
      return {
        response: jsonResponse({ sprint: started }),
        event: { workspaceId: sprint.workspace_id, boardId: sprint.board_id },
      }
    }
    if (sprint.status !== 'active')
      return { response: conflict('Start this sprint before completing it.'), event: null }
    let rolloverSprintId: number | null = null
    let rolloverSprintName: string | null = null
    if (body.rollover_sprint_id != null && body.rollover_sprint_id !== '') {
      const targetId = Number(body.rollover_sprint_id)
      if (!Number.isSafeInteger(targetId) || targetId <= 0 || targetId === sprint.id)
        return { response: invalid('rollover_sprint_id', 'Choose a planned cycle on this board for rollover.'), event: null }
      const nextSprint = await first(
        "SELECT id, name FROM sprints WHERE id = ? AND board_id = ? AND status = 'planned' LIMIT 1",
        [targetId, sprint.board_id],
      )
      if (!nextSprint)
        return { response: invalid('rollover_sprint_id', 'Rollover target must be a planned cycle on the same board.'), event: null }
      rolloverSprintId = Number(nextSprint.id)
      rolloverSprintName = String(nextSprint.name || '')
    }
    // Delivered velocity counts completed (not canceled) issues; canceled issues are neither delivered nor carried over.
    const totals = await first(`SELECT
      COUNT(CASE WHEN COALESCE(col.state_category, CASE WHEN col.github_state_mapping = 'closed' THEN 'completed' ELSE 'unstarted' END) != 'canceled' THEN 1 END) AS committed,
      COALESCE(SUM(CASE WHEN COALESCE(col.state_category, CASE WHEN col.github_state_mapping = 'closed' THEN 'completed' ELSE 'unstarted' END) != 'canceled' THEN c.story_points END), 0) AS points,
      COUNT(CASE WHEN COALESCE(col.state_category, CASE WHEN col.github_state_mapping = 'closed' THEN 'completed' ELSE 'unstarted' END) = 'completed' THEN 1 END) AS delivered,
      COALESCE(SUM(CASE WHEN COALESCE(col.state_category, CASE WHEN col.github_state_mapping = 'closed' THEN 'completed' ELSE 'unstarted' END) = 'completed' THEN c.story_points END), 0) AS done
      FROM cards c JOIN board_columns col ON col.id = c.column_id
      WHERE c.sprint_id = ? AND c.board_id = ? AND c.is_archived = 0`, [sprint.id, sprint.board_id])
    const completed = await first(`UPDATE sprints SET status = 'completed', end_date = COALESCE(end_date, ?),
      committed_cards = ?, delivered_cards = ?, carried_cards = ?, committed_points = ?, delivered_points = ?, carried_points = ?, updated_at = ?
      WHERE id = ? RETURNING *`, [now.slice(0, 10), totals.committed, totals.delivered, totals.committed - totals.delivered,
      totals.points, totals.done, totals.points - totals.done, now, sprint.id])
    await db.unsafe(`UPDATE cards SET sprint_id = ?, updated_at = ?, revision = revision + 1
      WHERE sprint_id = ? AND board_id = ? AND is_archived = 0 AND column_id IN
      (SELECT id FROM board_columns WHERE board_id = ? AND COALESCE(state_category, CASE WHEN github_state_mapping = 'closed' THEN 'completed' ELSE 'unstarted' END) NOT IN ('completed', 'canceled'))`,
    [rolloverSprintId, now, sprint.id, sprint.board_id, sprint.board_id])
    await recordActivity({
      workspaceId: sprint.workspace_id,
      boardId: sprint.board_id,
      actorUserId: user.id,
      actorName: user.name,
      action: 'sprint.completed',
      summary: rolloverSprintName
        ? `Completed cycle ${sprint.name} (${totals.delivered}/${totals.committed} delivered; unfinished moved to ${rolloverSprintName}).`
        : `Completed cycle ${sprint.name} (${totals.delivered}/${totals.committed} delivered).`,
      metadata: { sprint_id: sprint.id, rollover_sprint_id: rolloverSprintId, delivered: totals.delivered, committed: totals.committed },
    })
    return {
      response: jsonResponse({ sprint: completed, rollover_sprint_id: rolloverSprintId }),
      event: { workspaceId: sprint.workspace_id, boardId: sprint.board_id },
    }
  })
  if (outcome.event)
    publishWorkspaceEvent({ type: 'sprint.updated', workspaceId: outcome.event.workspaceId, boardId: outcome.event.boardId, actorUserId: user.id, actorName: user.name })
  return outcome.response
}
