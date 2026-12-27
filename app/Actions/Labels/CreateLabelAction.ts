import { Action } from '@stacksjs/actions/runtime'
import { currentUser, ensureUserWorkspace, jsonResponse, readJsonBody } from '../../Support/access'
import { first, invalid } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'CreateLabelAction',
  description: 'POST /labels',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const body = await readJsonBody(request)
    const name = String(body.name || '').trim().slice(0, 80)
    if (!name)
      return invalid('name', 'Label name is required.')

    const color = typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color.toLowerCase() : '#4a52d6'
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 200) || null : null
    const now = new Date().toISOString()
    const label = await first(
      `INSERT INTO workspace_labels (workspace_id, name, color, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, name) DO UPDATE SET color = excluded.color, description = excluded.description, updated_at = excluded.updated_at
       RETURNING *`,
      [workspace.id, name, color, description, now, now],
    )
    publishWorkspaceEvent({ type: 'board.updated', workspaceId: workspace.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ label }, 201)
  },
})
