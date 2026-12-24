import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { canManageWorkspace, currentUser, ensureUserWorkspace, readJsonBody } from '../app/Support/access'
import { first, invalid, rows } from '../app/Support/cards'
import { decryptSecret } from '../app/Support/crypto'
import { authorizedOrigin, approvalUrl, confirmCode, credential, decide, denied, random } from '../app/Support/cli-connect'
import { digest, integrationJson as json, previewUrl, projectPattern } from '../app/Support/integration'
import './hq-provision'

route.post('/api/cli/connect', async (request) => {
  const body = await readJsonBody(request)
  const code = 'phq_' + random()
  const confirm = confirmCode()
  const expires = Date.now() + 600_000
  const project = String(body.projectSlug ?? '').trim().toLowerCase()
  if (project && !projectPattern.test(project))
    return invalid('projectSlug', 'Invalid project slug.')
  const app = String(body.app || 'Stacks App').trim().slice(0, 80)
  await db.unsafe(`INSERT INTO cli_connect_sessions (code, confirm_code, app_name, status, expires_at, project_slug)
    VALUES (?, ?, ?, 'pending', ?, ?)`, [digest(code), digest(confirm), app, expires, project || null])
  return json({ code, confirmCode: confirm, approveUrl: approvalUrl(code), expiresAt: new Date(expires).toISOString() })
}).skipCsrf().rateLimit(10, 'minute')

route.get('/api/cli/connect/{code}/describe', request => decide(request, 'describe')).rateLimit(30, 'minute')
route.post('/api/cli/connect/{code}/approve', request => decide(request, 'approve')).rateLimit(10, 'minute')
route.post('/api/cli/connect/{code}/deny', request => decide(request, 'deny')).rateLimit(10, 'minute')

route.get('/api/cli/connect/{code}', async (request) => {
  const code = digest(String(request.params.code))
  return db.transaction(async () => {
    const session = await first('SELECT * FROM cli_connect_sessions WHERE code = ?', [code])
    if (!session || session.expires_at <= Date.now())
      return json({ status: 'expired' }, 410)
    if (session.status !== 'approved')
      return json({ status: session.status }, session.status === 'pending' ? 200 : 410)
    const key = decryptSecret(session.key_value)
    const readKey = decryptSecret(session.read_key_value)
    if (!key || !readKey)
      return json({ error: 'Credential delivery unavailable.' }, 503)
    const consumed = await first(`UPDATE cli_connect_sessions SET status = 'consumed', key_value = NULL, read_key_value = NULL
      WHERE code = ? AND status = 'approved' AND expires_at > ? RETURNING id`, [code, Date.now()])
    return consumed ? json({ status: 'approved', key, readKey }) : json({ status: 'consumed' }, 410)
  })
}).rateLimit(120, 'minute')

route.delete('/api/cli/credentials/{project}', async (request) => {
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
}).rateLimit(30, 'minute')

route.post('/api/v1/integrations/deployments', async (request) => {
  const auth = await credential(request, true)
  if (!auth)
    return json({ error: 'A project write key is required.' }, 401)
  const body = await readJsonBody(request)
  if (body.projectSlug !== auth.project_slug)
    return invalid('projectSlug', 'Use the project approved for this integration.')
  if (!['development', 'preview', 'staging', 'production'].includes(body.environment))
    return invalid('environment', 'Invalid deployment environment.')
  if (!['pending', 'building', 'deploying', 'live', 'failed', 'cancelled', 'rolled_back'].includes(body.status))
    return invalid('status', 'Invalid deployment status.')
  if (body.prNumber != null && (!Number.isSafeInteger(body.prNumber) || body.prNumber <= 0))
    return invalid('prNumber', 'Expected a positive PR number.')
  const url = previewUrl(body.previewUrl)
  if (body.previewUrl != null && !url)
    return invalid('previewUrl', 'Use a valid HTTPS URL.')
  const sha = String(body.commitSha ?? '').trim().toLowerCase()
  if (sha && !/^[a-f0-9]{7,64}$/.test(sha))
    return invalid('commitSha', 'Invalid commit SHA.')
  const supplied = String(request.headers.get('idempotency-key') || body.deliveryId || '').trim()
  if ((!supplied && !sha) || supplied.length > 200)
    return invalid('deliveryId', 'Supply a delivery ID or commit SHA.')
  const delivery = digest(JSON.stringify([supplied || sha, body.prNumber ?? null, body.environment, body.status]))
  const text = String(body.branch || '') + ' ' + String(body.commitMessage || '')
  const keys = [...new Set(text.toUpperCase().match(/\b(?:[A-Z0-9]{1,8}-\d+|[A-Z0-9_.-]{1,8}#\d+)\b/g) || [])]
  return db.transaction(async () => {
    const scope = [auth.workspace_id, auth.project_slug, delivery]
    const previous = await first('SELECT * FROM deployment_card_events WHERE workspace_id = ? AND project_slug = ? AND delivery_id = ?', scope)
    const matches = previous ? [] : await rows(`SELECT MIN(c.id) AS id, UPPER(c.card_key) AS issue_key FROM cards c
      JOIN boards b ON b.id = c.board_id WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0
      AND UPPER(c.card_key) IN (SELECT value FROM json_each(?)) GROUP BY UPPER(c.card_key) HAVING COUNT(*) = 1`,
    [auth.workspace_id, JSON.stringify(keys)])
    const event = previous ?? await first(`INSERT INTO deployment_card_events (workspace_id, project_slug, delivery_id,
      issue_keys_json, pr_number, commit_sha, environment, preview_url, status, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    [...scope, JSON.stringify(matches.map(c => c.issue_key)), body.prNumber ?? null, sha, body.environment, url, body.status, new Date().toISOString()])
    for (const card of matches)
      await db.unsafe('INSERT INTO deployment_cards (event_id, card_id) VALUES (?, ?)', [event.id, card.id])
    return json({ ok: true, id: 'depcard-' + event.id, syncedAt: event.synced_at, matchedIssueKeys: JSON.parse(event.issue_keys_json),
      prNumber: event.pr_number, commitSha: event.commit_sha, environment: event.environment, previewUrl: event.preview_url, status: event.status }, previous ? 200 : 201)
  })
}).skipCsrf().rateLimit(120, 'minute')

route.get('/api/v1/usage', async (request) => {
  const auth = await credential(request)
  if (!auth)
    return json({ error: 'A project key is required.' }, 401)
  const month = new Date().toISOString().slice(0, 7)
  const boards = await first('SELECT COUNT(*) AS n FROM boards WHERE workspace_id = ? AND is_archived = 0', [auth.workspace_id])
  const deploys = await first('SELECT COUNT(*) AS n FROM deployment_card_events WHERE workspace_id = ? AND synced_at >= ?', [auth.workspace_id, month + '-01'])
  function meter(name: string, used: number, quota: string | undefined, fallback: number, period: string) {
    const limit = Number.isSafeInteger(Number(quota)) && Number(quota) >= 0 ? Number(quota) : fallback
    return { meter: name, used, limit, period, state: used >= limit ? 'limit_reached' : 'ok', upgradeUrl: 'https://hqorgs.com/?projectshq=free#bundle' }
  }
  return json({ data: [meter('boards', boards.n, process.env.PROJECTSHQ_BOARD_LIMIT, 50, 'current'),
    meter('synced_deployments', deploys.n, process.env.PROJECTSHQ_DEPLOYMENT_LIMIT, 50_000, month)] })
}).rateLimit(60, 'minute')

route.get('/api/v1/summary', () => json({
  service: 'projectshq',
  status: 'ok',
  capabilities: ['kanban', 'github-two-way-sync', 'infrahq-deploy-cards', 'durable-cli-connect', 'issue-key-linking'],
}))
