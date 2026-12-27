import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, ensureUserWorkspace, jsonResponse, readJsonBody } from '../../Support/access'
import { rows } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'ReorderBoardsAction',
  description: 'POST /boards/reorder',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const body = await readJsonBody(request)
    const rawIds = Array.isArray(body.board_ids) ? body.board_ids.map(Number).filter(n => Number.isSafeInteger(n) && n > 0) : []
    const existing = await rows<{ id: number }>(
      'SELECT id FROM boards WHERE workspace_id = ? AND is_archived = 0 AND member_user_id IS NULL ORDER BY position ASC, id ASC',
      [workspace.id],
    )
    const validSet = new Set(existing.map(b => Number(b.id)))
    const ordered: number[] = []
    const seen = new Set<number>()

    for (const id of rawIds) {
      if (validSet.has(id) && !seen.has(id)) {
        seen.add(id)
        ordered.push(id)
      }
    }

    for (const b of existing) {
      const id = Number(b.id)

      if (!seen.has(id)) {
        seen.add(id)
        ordered.push(id)
      }
    }

    const now = new Date().toISOString()
    await db.transaction(async () => {
      for (let i = 0; i < ordered.length; i++)
        await db.unsafe('UPDATE boards SET position = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND position != ?', [i, now, ordered[i], workspace.id, i])
    })
    publishWorkspaceEvent({ type: 'board.updated', workspaceId: workspace.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, board_ids: ordered })
  },
})
