import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { canManageWorkspace, currentUser, jsonResponse } from '../../Support/access'
import { first } from '../../Support/cards'
import { invalidateWorkspaceWebhookCache } from '../../Support/webhooks'

export default new Action({
  name: 'DeleteWebhookAction',
  description: 'DELETE /webhooks/:webhookId',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const hook = await first('SELECT * FROM workspace_webhooks WHERE id = ?', [Number(request.params?.webhookId)])
    if (!hook || !await canManageWorkspace(user.id, hook.workspace_id, user.selectedTeamId))
      return jsonResponse({ error: 'Webhook not found' }, 404)

    await db.transaction(async () => {
      try {
        await db.unsafe('DELETE FROM workspace_webhook_deliveries WHERE webhook_id = ?', [hook.id])
      }
      catch {}
      await db.unsafe('DELETE FROM workspace_webhooks WHERE id = ?', [hook.id])
    })
    invalidateWorkspaceWebhookCache(Number(hook.workspace_id))

    return jsonResponse({ ok: true, id: hook.id })
  },
})
