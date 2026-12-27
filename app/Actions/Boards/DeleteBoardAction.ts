import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { canManageWorkspace, currentUser, findOwnedBoard, jsonResponse } from '../../Support/access'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'DeleteBoardAction',
  description: 'DELETE /boards/:boardId',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const boardId = Number(request.params?.boardId)
    const board = await findOwnedBoard(user, boardId)
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)
    if (!await canManageWorkspace(user.id, board.workspace_id, user.selectedTeamId))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const now = new Date().toISOString()
    await db.transaction(async () => {
      await db.unsafe('UPDATE github_repos SET board_id = NULL, sync_enabled = 0, updated_at = ? WHERE board_id = ?', [now, board.id])
      await db.unsafe('UPDATE boards SET is_archived = 1, updated_at = ? WHERE id = ?', [now, board.id])
    })
    publishWorkspaceEvent({ type: 'board.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true })
  },
})
