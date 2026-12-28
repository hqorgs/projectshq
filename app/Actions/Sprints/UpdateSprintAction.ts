import { Action } from '@stacksjs/actions/runtime'
import { currentUser, findOwnedBoard, jsonResponse, readJsonBody } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { first, invalid } from '../../Support/cards'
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
    let startDate: string | null = sprint.start_date
    if (body.start_date !== undefined) {
      if (body.start_date == null || body.start_date === '') {
        startDate = null
      }
      else {
        const startCheck = await checkInput<{ start_date: string }>({ start_date: body.start_date }, { start_date: 'IsoDate' })
        if (!startCheck.ok)
          return invalid('start_date', startCheck.message)
        startDate = startCheck.value.start_date
      }
    }
    let endDate: string | null = sprint.end_date
    if (body.end_date !== undefined) {
      if (body.end_date == null || body.end_date === '') {
        endDate = null
      }
      else {
        const endCheck = await checkInput<{ end_date: string }>({ end_date: body.end_date }, { end_date: 'IsoDate' })
        if (!endCheck.ok)
          return invalid('end_date', endCheck.message)
        endDate = endCheck.value.end_date
      }
    }
    if (startDate && endDate && endDate < startDate)
      return invalid('end_date', 'Enter an end date on or after the start date.')

    const expectedUpdatedAt = body.expected_updated_at
    if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== sprint.updated_at)
      return jsonResponse({ error: 'This cycle has changed. Reload it before saving.', updated_at: sprint.updated_at }, 409)

    const updated = expectedUpdatedAt !== undefined
      ? await first(
          'UPDATE sprints SET name = ?, goal = ?, start_date = ?, end_date = ?, updated_at = ? WHERE id = ? AND status != \'completed\' AND updated_at IS ? RETURNING *',
          [name, goal, startDate, endDate, new Date().toISOString(), sprint.id, expectedUpdatedAt],
        )
      : await first(
          'UPDATE sprints SET name = ?, goal = ?, start_date = ?, end_date = ?, updated_at = ? WHERE id = ? AND status != \'completed\' RETURNING *',
          [name, goal, startDate, endDate, new Date().toISOString(), sprint.id],
        )
    if (!updated) {
      const latest = await first<{ status: string, updated_at: string | null }>('SELECT status, updated_at FROM sprints WHERE id = ?', [sprint.id])
      if (latest?.status === 'completed')
        return jsonResponse({ error: 'Completed cycles are read-only.' }, 409)
      return jsonResponse({ error: 'This cycle has changed. Reload it before saving.', updated_at: latest?.updated_at ?? null }, 409)
    }
    publishWorkspaceEvent({ type: 'sprint.updated', workspaceId: board.workspace_id, boardId: sprint.board_id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ sprint: updated })
  },
})
