import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedColumn, inferStateCategory, isCompletedColumn, jsonResponse, readJsonBody, slugify, STATE_CATEGORIES } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { first, invalid, validCount } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'UpdateColumnAction',
  description: 'PATCH /columns/:columnId',
  method: 'PATCH',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const colId = Number(request.params?.columnId)
    const col = await findOwnedColumn(user, colId)
    if (!col)
      return jsonResponse({ error: 'Column not found' }, 404)

    const body = await readJsonBody(request)
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : col.name
    let color = col.color
    if (body.color !== undefined && body.color !== null && body.color !== '') {
      const colorCheck = await checkInput<{ color: string }>({ color: body.color }, { color: 'HexColor:6' })
      if (!colorCheck.ok)
        return invalid('color', 'Use a six-digit hex color (e.g. #64748b).')
      color = colorCheck.value.color
    }
    if (!validCount(body.wip_limit))
      return invalid('wip_limit', 'Use a nonnegative whole number for the WIP limit.')

    const wipLimit = body.wip_limit !== undefined ? (body.wip_limit === null || body.wip_limit === '' ? null : Math.max(0, Number(body.wip_limit))) : col.wip_limit
    const ghState = body.github_state_mapping === 'open' || body.github_state_mapping === 'closed' || body.github_state_mapping === 'none'
      ? body.github_state_mapping
      : col.github_state_mapping
    const ghLabel = body.github_label_mapping !== undefined ? (body.github_label_mapping ? String(body.github_label_mapping).trim().slice(0, 80) : null) : col.github_label_mapping
    const stateCategory = typeof body.state_category === 'string' && STATE_CATEGORIES.includes(body.state_category as any)
      ? body.state_category
      : (col.state_category || inferStateCategory(name, ghState))

    await db.unsafe(
      'UPDATE board_columns SET name = ?, slug = ?, color = ?, wip_limit = ?, state_category = ?, github_state_mapping = ?, github_label_mapping = ?, updated_at = ? WHERE id = ?',
      [name, slugify(name), color, wipLimit, stateCategory, ghState, ghLabel, new Date().toISOString(), col.id],
    )
    const updated = ((await db.unsafe('SELECT * FROM board_columns WHERE id = ? LIMIT 1', [col.id])) as unknown as any[])[0]
    // Cards already here finish, or stop being finished, along with their column.
    const completed = isCompletedColumn(updated)
    if (completed !== isCompletedColumn(col)) {
      await db.unsafe(
        'UPDATE cards SET completed_at = CASE WHEN ? = 1 THEN COALESCE(completed_at, ?) END, revision = revision + 1 WHERE column_id = ?',
        [completed ? 1 : 0, updated.updated_at, col.id],
      )
    }
    const board = await first('SELECT workspace_id FROM boards WHERE id = ?', [col.board_id])
    if (board)
      publishWorkspaceEvent({ type: 'column.updated', workspaceId: board.workspace_id, boardId: col.board_id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ column: updated })
  },
})
