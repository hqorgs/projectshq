import { randomBytes } from 'node:crypto'
import process from 'node:process'
import { db } from '@stacksjs/database'
import { sameOrigin } from '@stacksjs/security'
import { canManageWorkspace, currentUser, ensureUserWorkspace, readJsonBody } from './access'
import { first, invalid } from './cards'
import { encryptSecret } from './crypto'
import { digest, integrationJson as json } from './integration'

export const random = () => randomBytes(32).toString('base64url')
export const denied = () => json({ error: 'Workspace administrator access required.' }, 403)

export function confirmCode() {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
  const value = [...randomBytes(8)].map(n => alphabet[n % alphabet.length]).join('')
  return value.slice(0, 4) + '-' + value.slice(4)
}

export function approvalUrl(code: string) {
  const base = process.env.APP_URL || process.env.APP_DOMAIN || 'projectshq.org'
  const url = new URL('/dashboard', base.includes('://') ? base : 'https://' + base)
  url.searchParams.set('connect', code)
  return url.toString()
}

export function authorizedOrigin(request: Pick<Request, 'headers'>) {
  return /^Bearer /i.test(request.headers.get('authorization') || '') || sameOrigin(request, { allowMissingOrigin: false })
}

export async function credential(request: Pick<Request, 'headers'>, write = false) {
  const value = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!value)
    return null
  const entry = await first(`SELECT workspace_id, approver_id, project_slug, scope FROM integration_credentials
    WHERE token_hash = ? AND revoked_at IS NULL`, [digest(value)])
  if (!entry || (write && entry.scope !== 'write') || !await canManageWorkspace(entry.approver_id, entry.workspace_id))
    return null
  return entry
}

export async function decide(request: any, action: 'describe' | 'approve' | 'deny') {
  const user = await currentUser(request)
  if (!user)
    return json({ error: 'Sign in first.' }, 401)
  if (action !== 'describe' && !authorizedOrigin(request))
    return json({ error: 'Use the ProjectsHQ dashboard to approve.' }, 403)
  const workspace = await ensureUserWorkspace(user, request)
  const code = digest(String(request.params.code))
  const body = action === 'approve' ? await readJsonBody(request) : {}
  return db.transaction(async () => {
    if (!await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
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
