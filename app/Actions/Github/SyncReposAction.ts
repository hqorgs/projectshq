import { Action } from '@stacksjs/actions/runtime'
import { getWorkspaceConnection, syncAllEnabledRepos, syncSingleRepo } from '../../Services/GitHub/sync'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse, readJsonBody } from '../../Support/access'

export default new Action({
  name: 'SyncReposAction',
  description: 'POST /github/sync',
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

    const body = await readJsonBody(request)

    try {
      if (body.repo_id) {
        const result = await syncSingleRepo(conn.id, Number(body.repo_id), { forceFull: body.force === true })
        return jsonResponse({ ok: true, result })
      }

      const summary = await syncAllEnabledRepos(conn.id, {
        enableAll: body.enable_all === true,
        forceFull: body.force === true,
        actorName: user.name,
      })
      return jsonResponse({ ok: true, ...summary })
    }
    catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : 'Sync failed' }, 400)
    }
  },
})
