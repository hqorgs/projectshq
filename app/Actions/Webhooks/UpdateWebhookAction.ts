import { Action } from '@stacksjs/actions/runtime'
import { canManageWorkspace, currentUser, jsonResponse, readJsonBody } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { first, invalid } from '../../Support/cards'
import { encryptSecret, maskSecret } from '../../Support/crypto'
import { safeJsonArray } from '../../Support/presenters'
import { invalidateWorkspaceWebhookCache, sanitizeWebhookEvents, validateWebhookUrl } from '../../Support/webhooks'

export default new Action({
  name: 'UpdateWebhookAction',
  description: 'PATCH /webhooks/:webhookId',
  method: 'PATCH',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const hook = await first('SELECT * FROM workspace_webhooks WHERE id = ?', [Number(request.params?.webhookId)])
    if (!hook || !await canManageWorkspace(user.id, hook.workspace_id, user.selectedTeamId))
      return jsonResponse({ error: 'Webhook not found' }, 404)

    const body = await readJsonBody(request)
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : hook.name
    let url = hook.url

    if (body.url !== undefined) {
      const urlCheck = await checkInput<{ url: string }>({ url: body.url }, { url: 'SafeUrl:https,public' })
      if (!urlCheck.ok)
        return invalid('url', urlCheck.message)

      const checked = validateWebhookUrl(urlCheck.value.url)
      if (!checked.ok)
        return invalid('url', checked.error)

      url = checked.url
    }

    const eventsJson = Array.isArray(body.events) ? JSON.stringify(sanitizeWebhookEvents(body.events)) : hook.events_json
    const isEnabled = body.is_enabled !== undefined ? (body.is_enabled ? 1 : 0) : hook.is_enabled
    let rotatedSecret: string | null = null
    let secretEnc = hook.secret_encrypted

    if (body.rotate_secret === true) {
      rotatedSecret = crypto.randomUUID().replace(/-/g, '')
      secretEnc = encryptSecret(rotatedSecret)
    }
    else if (typeof body.secret === 'string' && body.secret.trim()) {
      rotatedSecret = body.secret.trim().slice(0, 200)
      secretEnc = encryptSecret(rotatedSecret)
    }

    const updated = await first(
      `UPDATE workspace_webhooks SET name = ?, url = ?, secret_encrypted = ?, events_json = ?, is_enabled = ?, updated_at = ?
        WHERE id = ? RETURNING id, workspace_id, name, url, events_json, is_enabled, last_delivery_status, last_delivered_at, created_at, updated_at`,
      [name, url, secretEnc, eventsJson, isEnabled, new Date().toISOString(), hook.id],
    )
    invalidateWorkspaceWebhookCache(Number(hook.workspace_id))
    return new Response(
      JSON.stringify({
        webhook: {
          ...updated,
          is_enabled: Boolean(updated.is_enabled),
          events: safeJsonArray(updated.events_json),
          ...(rotatedSecret ? { secret: rotatedSecret, secret_preview: maskSecret(rotatedSecret) } : {}),
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } },
    )
  },
})
