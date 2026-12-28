import { Action } from '@stacksjs/actions/runtime'
import process from 'node:process'
import { connectGitHubAccount } from '../../Services/GitHub/sync'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse, readJsonBody } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { invalid } from '../../Support/cards'
import { publicRepo } from '../../Support/presenters'

export default new Action({
  name: 'ConnectAction',
  description: 'POST /github/connect',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    if (!await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const body = await readJsonBody(request)
    if (body.use_env_token && process.env.PROJECTSHQ_GITHUB_WORKSPACE !== workspace.slug)
      return jsonResponse({ error: 'No server token configured for this workspace.' }, 403)

    const token = String(body.use_env_token ? (process.env.GITHUB_TOKEN || '') : (body.access_token || '')).trim()
    if (!token)
      return jsonResponse({ error: 'A GitHub personal access token is required' }, 400)

    const rawOrgs = Array.isArray(body.watched_orgs)
      ? body.watched_orgs.map((s: unknown) => String(s ?? '').trim()).filter(Boolean)
      : (typeof body.watched_orgs === 'string'
          ? body.watched_orgs.split(',').map((s: string) => s.trim()).filter(Boolean)
          : [])

    const watchedOrgs: string[] = []
    const seenOrgs = new Set<string>()
    for (const rawOrg of rawOrgs) {
      const check = await checkInput<{ org: string }>({ org: rawOrg }, { org: 'GithubHandle' })
      if (!check.ok)
        return invalid('watched_orgs', `Invalid GitHub organization "${rawOrg}": ${check.message}`)
      const login = check.value.org.toLowerCase()
      if (!seenOrgs.has(login)) {
        seenOrgs.add(login)
        watchedOrgs.push(login)
      }
    }

    try {
      const result = await connectGitHubAccount({
        workspaceId: workspace.id,
        userId: user.id,
        actorName: user.name,
        accessToken: token,
        watchedOrgs,
        autoSyncEnabled: body.auto_sync_enabled !== false,
        autoPushEnabled: body.auto_push_enabled !== false,
        syncPrs: body.sync_prs === true,
        webhookSecret: body.webhook_secret ? String(body.webhook_secret).trim() : null,
      })

      return jsonResponse({
        ok: true,
        account_login: result.connection.account_login,
        orgs: result.orgs,
        repos: result.repos.map(publicRepo),
      })
    }
    catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : 'GitHub connection failed' }, 400)
    }
  },
})
