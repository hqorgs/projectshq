import { Action } from '@stacksjs/actions/runtime'
import { currentUser, findOwnedBoard, jsonResponse, readJsonBody } from '../../Support/access'
import { first, invalid, validDate } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'UpdateSprintAction',
  description: 'PATCH /sprints/:sprintId',
  method: 'PATCH',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const sprint = await first('SELECT * FROM sprints WHERE id = ?', [Number(request.params?.sprintId)])
    if (!sprint)
      return jsonResponse({ error: 'Sprint not found' }, 404)

    const board = await findOwnedBoard(user, sprint.board_id)
    if (!board)
      return jsonResponse({ error: 'Sprint not found' }, 404)
    if (sprint.status === 'completed')
      return jsonResponse({ error: 'Completed cycles are read-only.' }, 409)

    const body = await readJsonBody(request)
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : sprint.name
    const goal = body.goal === undefined ? sprint.goal : (String(body.goal ?? '').trim().slice(0, 500) || null)
    const startDate = body.start_date === undefined ? sprint.start_date : (body.start_date || null)
    const endDate = body.end_date === undefined ? sprint.end_date : (body.end_date || null)
    if (!validDate(startDate))
      return invalid('start_date', 'Enter a valid start date.')
    if (!validDate(endDate) || (startDate && endDate && endDate < startDate))
      return invalid('end_date', 'Enter an end date on or after the start date.')

    const updated = await first(
      'UPDATE sprints SET name = ?, goal = ?, start_date = ?, end_date = ?, updated_at = ? WHERE id = ? RETURNING *',
      [name, goal, startDate, endDate, new Date().toISOString(), sprint.id],
    )
    publishWorkspaceEvent({ type: 'sprint.updated', workspaceId: board.workspace_id, boardId: sprint.board_id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ sprint: updated })
  },
})
