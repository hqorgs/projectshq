import { Action } from '@stacksjs/actions/runtime'
import { canManageWorkspace, currentUser, jsonResponse } from '../../Support/access'
import { first } from '../../Support/cards'
import { deliverWebhookOnce } from '../../Support/webhooks'

export default new Action({
  name: 'TestWebhookAction',
  description: 'POST /webhooks/:webhookId/test',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const hook = await first('SELECT * FROM workspace_webhooks WHERE id = ?', [Number(request.params?.webhookId)])
    if (!hook || !await canManageWorkspace(user.id, hook.workspace_id, user.selectedTeamId))
      return jsonResponse({ error: 'Webhook not found' }, 404)

    const res = await deliverWebhookOnce(hook, 'webhook.test', { workspaceId: hook.workspace_id, actorUserId: user.id, actorName: user.name })
    return jsonResponse(res, res.ok ? 200 : 502)
  },
})
