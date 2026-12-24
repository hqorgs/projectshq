import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedCard, findOwnedChecklistItem, jsonResponse, readJsonBody } from '../../Support/access'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'UpdateChecklistItemAction',
  description: 'PATCH /checklists/:itemId',
  method: 'PATCH',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const itemId = Number(request.params?.itemId)
    const item = await findOwnedChecklistItem(user, itemId)
    if (!item)
      return jsonResponse({ error: 'Checklist item not found' }, 404)

    const body = await readJsonBody(request)
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 255) : item.title
    const completed = typeof body.is_completed === 'boolean' ? (body.is_completed ? 1 : 0) : item.is_completed
    await db.unsafe('UPDATE card_checklists SET title = ?, is_completed = ?, updated_at = ? WHERE id = ?', [title, completed, new Date().toISOString(), item.id])
    const updated = ((await db.unsafe('SELECT * FROM card_checklists WHERE id = ? LIMIT 1', [item.id])) as unknown as any[])[0]
    const card = await findOwnedCard(user, item.card_id)
    if (card)
      publishWorkspaceEvent({ type: 'checklist.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ item: { ...updated, is_completed: Boolean(updated.is_completed) } })
  },
})
