import { createHmac, timingSafeEqual } from 'node:crypto'
import { db } from '@stacksjs/database'
import { verifySignedWebhook } from '@stacksjs/security'
import { canManageWorkspace } from '../Support/access'
import { first } from '../Support/cards'
import { digest, integrationJson as json, projectPattern } from '../Support/integration'

// Adapt HQ's split headers to the Stacks timestamped webhook format. Reject
// malformed fields before interpolation, including extra signature entries.
export function verifyHqWebhookReplay(rawBody: string | Buffer, timestamp: string, signature: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  const hex = /^(?:sha256=)?([a-f0-9]{64})$/i.exec(signature)?.[1]
  if (!secret.trim() || !hex || !/^[1-9]\d{0,10}$/.test(timestamp))
    return false
  try {
    return verifySignedWebhook(secret, `t=${timestamp},v1=${hex}`, rawBody, { now: nowSec * 1000, toleranceSeconds: 300 })
  }
  catch {
    return false
  }
}

export async function provisionProject(request: Request): Promise<Response> {
  const bearer = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  const unauthorized = () => json({ error: 'Provisioning authorization required.' }, 401)
  if (!bearer)
    return unauthorized()
  const token = process.env.PROJECTSHQ_PROVISION_TOKEN?.trim()
  const workspaceSlug = process.env.PROJECTSHQ_PROVISION_WORKSPACE?.trim()
  const team = process.env.PROJECTSHQ_PROVISION_TEAM?.trim()
  const appKey = process.env.APP_KEY
  if (!token || !workspaceSlug || !team || !appKey?.trim())
    return json({ error: 'Provisioning is not configured.' }, 503)
  if (!timingSafeEqual(Buffer.from(digest(bearer)), Buffer.from(digest(token))))
    return unauthorized()

  const bytes = Buffer.from(await request.arrayBuffer())
  const secret = process.env.PROJECTSHQ_PROVISION_SIGNING_SECRET || ''
  const timestamp = request.headers.get('x-hq-timestamp')
  const signature = request.headers.get('x-hq-signature-256')
  if ((secret || timestamp !== null || signature !== null) && !verifyHqWebhookReplay(bytes, timestamp ?? '', signature ?? '', secret))
    return unauthorized()

  let body: unknown
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  }
  catch {
    return json({ error: 'Invalid JSON.' }, 400)
  }
  // InfraHQ team IDs are external strings. Never use caller-supplied IDs to
  // select a local workspace or to nominate the approving administrator.
  if (!body || typeof body !== 'object' || !('teamId' in body) || body.teamId !== team)
    return json({ error: 'Invalid provisioning team.' }, 403)
  const slug = 'projectSlug' in body && typeof body.projectSlug === 'string' ? body.projectSlug.trim().toLowerCase() : ''
  if (!projectPattern.test(slug))
    return json({ error: 'Invalid project slug.' }, 422)

  return db.transaction(async () => {
    const workspace = await first<{ id: number, owner_id: number }>('SELECT id, owner_id FROM workspaces WHERE slug = ?', [workspaceSlug])
    if (!workspace || !await canManageWorkspace(workspace.owner_id, workspace.id))
      return json({ error: 'Workspace administrator access required.' }, 403)

    // Stable per binding and scope, even across retries and restarts. The
    // unique token_hash index arbitrates races. Only hashes are persisted.
    const issue = (scope: 'write' | 'read') => {
      const context = ['projectshq/infrahq/v1', digest(token), team, workspace.id, workspace.owner_id, slug, scope]
      const prefix = scope === 'write' ? 'phq_live_' : 'phq_read_'
      return prefix + createHmac('sha256', appKey).update(JSON.stringify(context)).digest('base64url')
    }
    const key = issue('write')
    const readKey = issue('read')
    const hashes = [digest(key), digest(readKey)]
    const revoked = await first('SELECT id FROM integration_credentials WHERE token_hash IN (?, ?) AND revoked_at IS NOT NULL', hashes)
    if (revoked)
      return json({ error: 'Provisioning credentials have been revoked.' }, 409)
    const created = await first(`INSERT INTO integration_credentials
      (workspace_id, approver_id, project_slug, token_hash, scope, app_name)
      VALUES (?, ?, ?, ?, 'write', 'InfraHQ'), (?, ?, ?, ?, 'read', 'InfraHQ')
      ON CONFLICT(token_hash) DO NOTHING RETURNING id`,
    [workspace.id, workspace.owner_id, slug, hashes[0], workspace.id, workspace.owner_id, slug, hashes[1]])
    const record = await first(`SELECT strftime('%Y-%m-%dT%H:%M:%SZ', created_at) AS provisionedAt
      FROM integration_credentials WHERE token_hash = ?`, [hashes[0]])
    return json({ ok: true, service: 'projectshq', projectSlug: slug, key, readKey,
      deepLinkScheme: 'projectshq://', provisionedAt: record?.provisionedAt }, created ? 201 : 200)
  })
}
