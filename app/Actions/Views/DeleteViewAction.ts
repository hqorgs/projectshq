import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { canManageWorkspace, currentUser, hasWorkspaceAccess, jsonResponse } from '../../Support/access'
import { first } from '../../Support/cards'

export default new Action({
  name: 'DeleteViewAction',
  description: 'DELETE /views/:viewId',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const view = await first('SELECT * FROM saved_views WHERE id = ?', [Number(request.params?.viewId)])
    if (!view || !await hasWorkspaceAccess(user, view.workspace_id))
      return jsonResponse({ error: 'View not found' }, 404)
    if (Number(view.owner_user_id) !== Number(user.id) && !await canManageWorkspace(user.id, view.workspace_id, user.selectedTeamId))
      return jsonResponse({ error: 'Forbidden' }, 403)

    await db.unsafe('DELETE FROM saved_views WHERE id = ?', [view.id])
    return jsonResponse({ ok: true, id: view.id })
  },
})
