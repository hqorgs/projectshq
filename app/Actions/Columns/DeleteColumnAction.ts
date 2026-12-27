import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedColumn, jsonResponse, resolveCompletedAt } from '../../Support/access'
import { compactLane, first } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'DeleteColumnAction',
  description: 'DELETE /columns/:columnId',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const colId = Number(request.params?.columnId)
    const col = await findOwnedColumn(user, colId)
    if (!col)
      return jsonResponse({ error: 'Column not found' }, 404)

    const board = await first('SELECT workspace_id FROM boards WHERE id = ?', [col.board_id])
    const res = await db.transaction(async () => {
      const siblings = ((await db.unsafe('SELECT id, state_category, github_state_mapping FROM board_columns WHERE board_id = ? AND id != ? ORDER BY position ASC', [col.board_id, col.id])) as unknown as Array<{ id: number, state_category?: string | null, github_state_mapping?: string | null }>) ?? []
      const fallbackSibling = siblings[0]
      if (!fallbackSibling)
        return jsonResponse({ error: 'A board must keep at least one column' }, 400)

      const now = new Date().toISOString()
      const destCompleted = Boolean(resolveCompletedAt(fallbackSibling, null, now))

      // The cards join the end of the other lane, in the order they had here.
      const end = await first<{ pos: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE board_id = ? AND column_id = ? AND is_archived = 0', [col.board_id, fallbackSibling.id])
      await db.unsafe(
        `UPDATE cards SET column_id = ?, position = position + ?, completed_at = CASE WHEN ? = 1 THEN COALESCE(completed_at, ?) END,
           revision = revision + 1, updated_at = ? WHERE board_id = ? AND column_id = ?`,
        [fallbackSibling.id, Number(end?.pos ?? 0), destCompleted ? 1 : 0, now, now, col.board_id, col.id],
      )

      await compactLane(fallbackSibling.id, col.board_id)
      await db.unsafe('DELETE FROM board_columns WHERE id = ?', [col.id])
      return jsonResponse({ ok: true })
    })
    if (res.status === 200 && board)
      publishWorkspaceEvent({ type: 'column.updated', workspaceId: board.workspace_id, boardId: col.board_id, actorUserId: user.id, actorName: user.name })
    return res
  },
})
