import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { getWorkspaceConnection, remapRepository } from '../../Services/GitHub/sync'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse, readJsonBody } from '../../Support/access'
import { first, invalid } from '../../Support/cards'
import { publicRepo } from '../../Support/presenters'

export default new Action({
  name: 'UpdateRepoAction',
  description: 'PATCH /github/repos/:repoId',
  method: 'PATCH',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    if (!await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const conn = await getWorkspaceConnection(workspace.id)
    if (!conn)
      return jsonResponse({ error: 'GitHub not connected' }, 404)

    const repoId = Number(request.params?.repoId)
    const repo = ((await db.unsafe('SELECT * FROM github_repos WHERE id = ? AND connection_id = ? LIMIT 1', [repoId, conn.id])) as unknown as any[])[0]
    if (!repo)
      return jsonResponse({ error: 'Repository not found' }, 404)

    const body = await readJsonBody(request)
    const syncEnabled = typeof body.sync_enabled === 'boolean' ? Number(body.sync_enabled) : null
    const autoCreateBoard = typeof body.auto_create_board === 'boolean' ? (body.auto_create_board ? 1 : 0) : repo.auto_create_board
    const modeChanged = autoCreateBoard !== repo.auto_create_board
    const boardId = body.board_id != null && body.board_id !== '' ? Number(body.board_id) : null
    if (boardId != null && (!Number.isSafeInteger(boardId) || !await first('SELECT id FROM boards WHERE id = ? AND workspace_id = ? AND is_archived = 0', [boardId, workspace.id])))
      return invalid('board_id', 'Choose a board in this workspace.')
    if (syncEnabled && repo.is_archived)
      return invalid('sync_enabled', 'Archived repositories cannot be enabled.')

    if (modeChanged || body.board_id !== undefined) {
      try {
        await remapRepository(conn.id, repoId, boardId, Boolean(autoCreateBoard))
      }
      catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : 'Unable to remap repository' }, 409)
      }
    }

    const updated = await first(`UPDATE github_repos SET sync_enabled = COALESCE(?, sync_enabled), updated_at = ?
      WHERE id = ? AND connection_id = ? AND (is_archived = 0 OR ? IS NOT 1) RETURNING *`,
    [syncEnabled, new Date().toISOString(), repo.id, conn.id, syncEnabled])
    if (!updated)
      return jsonResponse({ error: 'Repository changed. Refresh and try again.' }, 409)

    return jsonResponse({ repo: publicRepo(updated) })
  },
})
