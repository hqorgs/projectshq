import { Action } from '@stacksjs/actions/runtime'
import { getWorkspaceConnection } from '../../Services/GitHub/sync'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'
import { rows } from '../../Support/cards'

export default new Action({
  name: 'ListDeliveriesAction',
  description: 'GET /github/webhooks/deliveries',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    if (!await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const conn = await getWorkspaceConnection(workspace.id)
    if (!conn)
      return jsonResponse({ deliveries: [] })

    const deliveries = await rows<any>(
      'SELECT * FROM github_webhook_deliveries WHERE connection_id = ? ORDER BY id DESC LIMIT 50',
      [conn.id],
    )
    return jsonResponse({ deliveries })
  },
})
