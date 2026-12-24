import { Action } from '@stacksjs/actions/runtime'
import { canManageWorkspace, currentUser, jsonResponse } from '../../Support/access'
import { first, rows } from '../../Support/cards'

export default new Action({
  name: 'ListDeliveriesAction',
  description: 'GET /webhooks/:webhookId/deliveries',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const hook = await first('SELECT id, workspace_id FROM workspace_webhooks WHERE id = ?', [Number(request.params?.webhookId)])
    if (!hook || !await canManageWorkspace(user.id, hook.workspace_id, user.selectedTeamId))
      return jsonResponse({ error: 'Webhook not found' }, 404)

    let deliveries: any[] = []

    try {
      deliveries = await rows<any>(
        `SELECT id, webhook_id, event_type, status, http_status, error, delivered_at
         FROM workspace_webhook_deliveries
         WHERE webhook_id = ?
         ORDER BY id DESC LIMIT 50`,
        [hook.id],
      )
    }
    catch {
      deliveries = []
    }

    return jsonResponse({ deliveries })
  },
})
