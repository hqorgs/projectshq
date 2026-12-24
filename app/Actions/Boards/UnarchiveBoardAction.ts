import { Action } from '@stacksjs/actions/runtime'
import { canManageWorkspace, currentUser, jsonResponse } from '../../Support/access'
import { first } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'UnarchiveBoardAction',
  description: 'POST /boards/:boardId/unarchive',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const boardId = Number(request.params?.boardId)
    const board = await first('SELECT * FROM boards WHERE id = ?', [boardId])
    if (!board || !await canManageWorkspace(user.id, board.workspace_id, user.selectedTeamId))
      return jsonResponse({ error: 'Board not found' }, 404)

    const now = new Date().toISOString()
    const updated = await first('UPDATE boards SET is_archived = 0, updated_at = ? WHERE id = ? RETURNING *', [now, board.id])
    publishWorkspaceEvent({ type: 'board.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, board: updated })
  },
})
