import { Action } from '@stacksjs/actions/runtime'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse, readJsonBody } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { first, invalid } from '../../Support/cards'
import { encryptSecret, maskSecret } from '../../Support/crypto'
import { invalidateWorkspaceWebhookCache, MAX_WORKSPACE_WEBHOOKS, sanitizeWebhookEvents, validateWebhookUrl } from '../../Support/webhooks'

export default new Action({
  name: 'CreateWebhookAction',
  description: 'POST /webhooks',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    if (!await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const countRow = await first<{ count: number }>('SELECT COUNT(*) AS count FROM workspace_webhooks WHERE workspace_id = ?', [workspace.id])
    if (Number(countRow?.count ?? 0) >= MAX_WORKSPACE_WEBHOOKS)
      return jsonResponse({ error: `Workspaces can configure up to ${MAX_WORKSPACE_WEBHOOKS} outbound webhooks.` }, 400)

    const body = await readJsonBody(request)
    const name = String(body.name || '').trim().slice(0, 120)
    if (!name)
      return invalid('name', 'Webhook name is required.')

    const urlCheck = await checkInput<{ url: string }>({ url: body.url }, { url: 'SafeUrl:https,public' })
    if (!urlCheck.ok)
      return invalid('url', urlCheck.message)

    // Keep extra SSRF checks (embedded credentials, IPv6 transition ranges) until stacksjs/stacks#3764 lands upstream.
    const checked = validateWebhookUrl(urlCheck.value.url)
    if (!checked.ok)
      return invalid('url', checked.error)

    const rawSecret = typeof body.secret === 'string' && body.secret.trim() ? body.secret.trim().slice(0, 200) : crypto.randomUUID().replace(/-/g, '')
    const events = sanitizeWebhookEvents(body.events)
    const now = new Date().toISOString()
    const hook = await first(
      `INSERT INTO workspace_webhooks (workspace_id, name, url, secret_encrypted, events_json, is_enabled, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?) RETURNING id, workspace_id, name, url, events_json, is_enabled, last_delivery_status, last_delivered_at, created_at, updated_at`,
      [workspace.id, name, checked.url, encryptSecret(rawSecret), JSON.stringify(events), user.id, now, now],
    )
    invalidateWorkspaceWebhookCache(workspace.id)
    return new Response(
      JSON.stringify({ webhook: { ...hook, is_enabled: Boolean(hook.is_enabled), events, secret: rawSecret, secret_preview: maskSecret(rawSecret) } }),
      { status: 201, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } },
    )
  },
})
