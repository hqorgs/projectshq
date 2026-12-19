import { createHash, randomBytes } from 'node:crypto'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { sameOrigin } from '@stacksjs/security'
import { canManageWorkspace, currentUser, ensureUserWorkspace, readJsonBody } from '../app/Support/access'
import { first, invalid, rows } from '../app/Support/cards'
import { decryptSecret, encryptSecret } from '../app/Support/crypto'

const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const random = () => randomBytes(32).toString('base64url')
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } })
const denied = () => json({ error: 'Workspace administrator access required.' }, 403)
const projectPattern = /^[a-z0-9][a-z0-9._-]{0,119}$/

function confirmCode() {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
  const value = [...randomBytes(8)].map(n => alphabet[n % alphabet.length]).join('')
  return value.slice(0, 4) + '-' + value.slice(4)
}

function approvalUrl(code: string) {
  const base = process.env.APP_URL || process.env.APP_DOMAIN || 'projectshq.org'
  const url = new URL('/dashboard', base.includes('://') ? base : 'https://' + base)
  url.searchParams.set('connect', code)
  return url.toString()
}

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

function authorizedOrigin(request: Request) {
  return /^Bearer /i.test(request.headers.get('authorization') || '') || sameOrigin(request, { allowMissingOrigin: false })
}

async function decide(request: any, action: 'describe' | 'approve' | 'deny') {
  const user = await currentUser(request)
  if (!user)
    return json({ error: 'Sign in first.' }, 401)
  if (action !== 'describe' && !authorizedOrigin(request))
    return json({ error: 'Use the ProjectsHQ dashboard to approve.' }, 403)
  const workspace = await ensureUserWorkspace(user, request)
  const code = digest(String(request.params.code))
  const body = action === 'approve' ? await readJsonBody(request) : {}
  return db.transaction(async () => {
    if (!await canManageWorkspace(user.id, workspace.id))
      return denied()
    const session = await first('SELECT * FROM cli_connect_sessions WHERE code = ?', [code])
    if (!session || session.expires_at <= Date.now())
      return json({ error: 'Expired connection request.' }, 410)
    if (session.status !== 'pending')
      return json({ error: 'Already decided.' }, 409)
    const project = session.project_slug || workspace.slug
    if (action === 'describe')
      return json({ app: session.app_name, projectSlug: project, workspaceId: workspace.id, workspaceName: workspace.name, expires_at: new Date(session.expires_at).toISOString() })
    if (body.workspaceId !== undefined && body.workspaceId !== workspace.id)
      return json({ error: 'Your workspace changed. Review the request again.' }, 409)
    const approve = action === 'approve'
    if (approve && digest(String(body.confirm || '').trim().toUpperCase()) !== session.confirm_code)
      return invalid('confirm', 'Enter the matching CLI confirmation code.')
    const key = 'phq_live_' + random()
    const readKey = 'phq_read_' + random()
    const result = await first(`UPDATE cli_connect_sessions SET status = ?, key_value = ?, read_key_value = ?, updated_at = CURRENT_TIMESTAMP
      WHERE code = ? AND status = 'pending' AND expires_at > ? RETURNING id`,
    [approve ? 'approved' : 'denied', approve ? encryptSecret(key) : null, approve ? encryptSecret(readKey) : null, code, Date.now()])
    if (!result)
      return json({ error: 'Request expired or already decided.' }, 409)
    if (approve) {
      for (const [value, scope] of [[key, 'write'], [readKey, 'read']] as const) {
        await db.unsafe(`INSERT INTO integration_credentials (workspace_id, approver_id, project_slug, token_hash, scope, app_name)
          VALUES (?, ?, ?, ?, ?, ?)`, [workspace.id, user.id, project, digest(value), scope, session.app_name])
      }
    }
    return json({ ok: true, app: session.app_name })
  })
}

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

async function credential(request: Request, write = false) {
  const value = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!value)
    return null
  const entry = await first(`SELECT workspace_id, approver_id, project_slug, scope FROM integration_credentials
    WHERE token_hash = ? AND revoked_at IS NULL`, [digest(value)])
  if (!entry || (write && entry.scope !== 'write') || !await canManageWorkspace(entry.approver_id, entry.workspace_id))
    return null
  return entry
}

route.delete('/api/cli/credentials/{project}', async (request) => {
  const user = await currentUser(request)
  if (!user || !authorizedOrigin(request))
    return denied()
  const workspace = await ensureUserWorkspace(user, request)
  if (!await canManageWorkspace(user.id, workspace.id))
    return denied()
  await db.unsafe('UPDATE integration_credentials SET revoked_at = CURRENT_TIMESTAMP WHERE workspace_id = ? AND project_slug = ?',
    [workspace.id, request.params.project])
  return json({ ok: true })
})

function previewUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048 || !URL.canParse(value))
    return null
  const url = new URL(value)
  return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
}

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
    return { meter: name, used, limit, period, state: used >= limit ? 'limit_reached' : 'ok', upgradeUrl: 'https://projectshq.org/pricing' }
  }
  return json({ data: [meter('boards', boards.n, process.env.PROJECTSHQ_BOARD_LIMIT, 50, 'current'),
    meter('synced_deployments', deploys.n, process.env.PROJECTSHQ_DEPLOYMENT_LIMIT, 50_000, month)] })
}).rateLimit(60, 'minute')

route.get('/api/v1/summary', () => json({
  service: 'projectshq',
  status: 'ok',
  capabilities: ['kanban', 'github-two-way-sync', 'infrahq-deploy-cards', 'durable-cli-connect', 'issue-key-linking'],
}))
