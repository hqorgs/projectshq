import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { getWorkspaceConnection } from '../../Services/GitHub/sync'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'

export default new Action({
  name: 'DisconnectAction',
  description: 'DELETE /github/disconnect',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    if (!await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const conn = await getWorkspaceConnection(workspace.id)
    if (!conn)
      return jsonResponse({ ok: true })

    await db.transaction(async () => {
      try {
        await db.unsafe('DELETE FROM github_webhook_deliveries WHERE connection_id = ?', [conn.id])
      }
      catch {}
      await db.unsafe('DELETE FROM github_repos WHERE connection_id = ?', [conn.id])
      await db.unsafe('DELETE FROM github_connections WHERE id = ?', [conn.id])
    })

    return jsonResponse({ ok: true })
  },
})
