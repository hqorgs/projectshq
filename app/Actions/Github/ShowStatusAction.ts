import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import process from 'node:process'
import { getWorkspaceConnection } from '../../Services/GitHub/sync'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'
import { decryptSecret, maskSecret } from '../../Support/crypto'
import { publicRepo, safeJsonArray } from '../../Support/presenters'

export default new Action({
  name: 'ShowStatusAction',
  description: 'GET /github/status',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const manager = await canManageWorkspace(user.id, workspace.id, user.selectedTeamId)
    const conn = await getWorkspaceConnection(workspace.id)
    if (!conn)
      return jsonResponse({ connected: false, has_env_token: Boolean(manager && process.env.GITHUB_TOKEN && process.env.PROJECTSHQ_GITHUB_WORKSPACE === workspace.slug), repos: [] })

    const repos = ((await db.unsafe(
      'SELECT * FROM github_repos WHERE connection_id = ? ORDER BY sync_enabled DESC, open_issues_count DESC, full_name ASC',
      [conn.id],
    )) as unknown as any[]) ?? []

    return jsonResponse({
      connected: true,
      id: conn.id,
      account_login: conn.account_login,
      account_avatar: conn.account_avatar,
      token_preview: manager ? maskSecret(decryptSecret(conn.access_token)) : undefined,
      token_scopes: conn.token_scopes,
      watched_orgs: safeJsonArray(conn.watched_orgs_json),
      auto_sync_enabled: Boolean(conn.auto_sync_enabled),
      auto_push_enabled: Boolean(conn.auto_push_enabled),
      sync_interval_minutes: conn.sync_interval_minutes,
      webhook_configured: Boolean(conn.webhook_secret),
      sync_prs: Boolean(conn.sync_prs),
      last_synced_at: conn.last_synced_at,
      last_sync_status: conn.last_sync_status,
      last_sync_summary: conn.last_sync_summary,
      has_env_token: Boolean(manager && process.env.GITHUB_TOKEN && process.env.PROJECTSHQ_GITHUB_WORKSPACE === workspace.slug),
      repos: repos.map(publicRepo),
    })
  },
})
