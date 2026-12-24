import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { canManageWorkspace, currentUser, ensureUserWorkspace } from '../../Support/access'
import { authorizedOrigin, denied } from '../../Support/cli-connect'
import { integrationJson as json } from '../../Support/integration'

export default new Action({
  name: 'RevokeCredentialsAction',
  description: 'DELETE /api/cli/credentials/{project}',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return json({ error: 'Unauthorized' }, 401)
    if (!authorizedOrigin(request))
      return denied()

    const workspace = await ensureUserWorkspace(user, request)
    if (!await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
      return denied()

    await db.unsafe('UPDATE integration_credentials SET revoked_at = CURRENT_TIMESTAMP WHERE workspace_id = ? AND project_slug = ?',
      [workspace.id, request.params.project])
    return json({ ok: true })
  },
})
