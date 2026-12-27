import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'
import { first } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'DeleteLabelAction',
  description: 'DELETE /labels/:labelId',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const existing = await first('SELECT * FROM workspace_labels WHERE id = ? AND workspace_id = ?', [Number(request.params?.labelId), workspace.id])
    if (!existing)
      return jsonResponse({ error: 'Label not found' }, 404)

    await db.unsafe('DELETE FROM workspace_labels WHERE id = ?', [existing.id])
    publishWorkspaceEvent({ type: 'board.updated', workspaceId: workspace.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, id: existing.id })
  },
})
