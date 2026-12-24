import { Action } from '@stacksjs/actions/runtime'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'
import { rows } from '../../Support/cards'
import { safeJsonArray } from '../../Support/presenters'

export default new Action({
  name: 'ListWebhooksAction',
  description: 'GET /webhooks',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    if (!await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const hooks = await rows<any>('SELECT id, workspace_id, name, url, events_json, is_enabled, last_delivery_status, last_delivered_at, created_at, updated_at FROM workspace_webhooks WHERE workspace_id = ? ORDER BY id DESC', [workspace.id])
    return jsonResponse({
      webhooks: hooks.map(h => ({ ...h, is_enabled: Boolean(h.is_enabled), events: safeJsonArray(h.events_json) })),
    })
  },
})
