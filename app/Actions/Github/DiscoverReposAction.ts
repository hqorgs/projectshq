import { Action } from '@stacksjs/actions/runtime'
import { discoverRepositories, getWorkspaceConnection } from '../../Services/GitHub/sync'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'
import { publicRepo } from '../../Support/presenters'

export default new Action({
  name: 'DiscoverReposAction',
  description: 'POST /github/discover',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    if (!await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const conn = await getWorkspaceConnection(workspace.id)
    if (!conn)
      return jsonResponse({ error: 'Connect a GitHub account first' }, 400)

    try {
      const repos = await discoverRepositories(conn.id)
      return jsonResponse({ ok: true, repos: repos.map(publicRepo) })
    }
    catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : 'Repository discovery failed' }, 400)
    }
  },
})
