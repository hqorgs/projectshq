import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse, readJsonBody } from '../../Support/access'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'UpdateWorkspaceAction',
  description: 'PATCH /workspace',
  method: 'PATCH',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    if (!await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const body = await readJsonBody(request)
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : workspace.name
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : workspace.description
    const accent = typeof body.accent_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.accent_color.trim())
      ? body.accent_color.trim()
      : workspace.accent_color
    const now = new Date().toISOString()

    await db.unsafe(
      'UPDATE workspaces SET name = ?, description = ?, accent_color = ?, updated_at = ? WHERE id = ?',
      [name, description, accent, now, workspace.id],
    )
    const updated = ((await db.unsafe('SELECT * FROM workspaces WHERE id = ? LIMIT 1', [workspace.id])) as unknown as any[])[0]
    publishWorkspaceEvent({ type: 'board.updated', workspaceId: workspace.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ workspace: updated })
  },
})
