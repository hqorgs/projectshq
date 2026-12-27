import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedBoard, jsonResponse, readJsonBody } from '../../Support/access'
import { invalid, rows } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'ReorderColumnsAction',
  description: 'POST /boards/:boardId/columns/reorder',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const board = await findOwnedBoard(user, Number(request.params?.boardId))
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)

    const body = await readJsonBody(request)
    const submitted = Array.isArray(body.column_ids)
      ? [...new Set<number>(body.column_ids.map(Number).filter(n => Number.isSafeInteger(n) && n > 0))]
      : []
    if (!submitted.length)
      return invalid('column_ids', 'Provide an ordered list of column IDs.')

    const now = new Date().toISOString()
    await db.transaction(async () => {
      const existing = await rows<{ id: number }>('SELECT id FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [board.id])
      const validSet = new Set(existing.map(c => Number(c.id)))
      const ordered = [
        ...submitted.filter(id => validSet.has(id)),
        ...existing.map(c => Number(c.id)).filter(id => !submitted.includes(id)),
      ]

      for (let i = 0; i < ordered.length; i++) {
        await db.unsafe('UPDATE board_columns SET position = ?, updated_at = ? WHERE id = ? AND board_id = ? AND position != ?', [i, now, ordered[i], board.id, i])
      }
    })
    const columns = await rows('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [board.id])
    publishWorkspaceEvent({ type: 'column.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, columns })
  },
})
