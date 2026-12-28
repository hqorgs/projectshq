import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { getWorkspaceConnection } from '../../Services/GitHub/sync'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse, readJsonBody } from '../../Support/access'
import { invalid } from '../../Support/cards'
import { encryptSecret } from '../../Support/crypto'

export default new Action({
  name: 'UpdateSettingsAction',
  description: 'PATCH /github/settings',
  method: 'PATCH',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    if (!await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const conn = await getWorkspaceConnection(workspace.id)
    if (!conn)
      return jsonResponse({ error: 'GitHub not connected' }, 404)

    const body = await readJsonBody(request)
    const interval = body.sync_interval_minutes
    if (interval !== undefined && (!Number.isInteger(interval) || interval < 1 || interval > 1440))
      return invalid('sync_interval_minutes', 'Use a sync interval between 1 and 1440 minutes.')

    for (const key of ['auto_sync_enabled', 'auto_push_enabled', 'sync_prs']) {
      if (body[key] !== undefined && typeof body[key] !== 'boolean')
        return invalid(key, 'Supply a boolean setting.')
    }

    if (body.watched_orgs !== undefined && !Array.isArray(body.watched_orgs))
      return invalid('watched_orgs', 'Supply a list of organizations.')

    const secret = String(body.webhook_secret ?? '').trim()
    const flag = (value?: boolean) => value === undefined ? null : Number(value)
    // Merge only the submitted settings, including when two controls save concurrently.
    await db.transaction(async () => {
      if (body.sync_prs !== undefined) {
        await db.unsafe(`UPDATE github_repos SET etag = NULL WHERE connection_id = ?
          AND EXISTS (SELECT 1 FROM github_connections WHERE id = ? AND sync_prs IS NOT ?)`,
        [conn.id, conn.id, flag(body.sync_prs)])
      }

      await db.unsafe(
        `UPDATE github_connections SET auto_sync_enabled = COALESCE(?, auto_sync_enabled),
          auto_push_enabled = COALESCE(?, auto_push_enabled), sync_prs = COALESCE(?, sync_prs),
          watched_orgs_json = COALESCE(?, watched_orgs_json), sync_interval_minutes = COALESCE(?, sync_interval_minutes),
          webhook_secret = CASE WHEN ? THEN ? ELSE webhook_secret END, updated_at = ? WHERE id = ?`,
        [flag(body.auto_sync_enabled), flag(body.auto_push_enabled), flag(body.sync_prs),
          body.watched_orgs ? JSON.stringify(body.watched_orgs.map(String).filter(Boolean)) : null,
          interval ?? null, Number(body.webhook_secret !== undefined), secret ? encryptSecret(secret) : null,
          new Date().toISOString(), conn.id],
      )
    })
    return jsonResponse({ ok: true })
  },
})
