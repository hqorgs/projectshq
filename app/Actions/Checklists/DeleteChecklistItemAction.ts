import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedCard, findOwnedChecklistItem, jsonResponse } from '../../Support/access'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'DeleteChecklistItemAction',
  description: 'DELETE /checklists/:itemId',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const itemId = Number(request.params?.itemId)
    const item = await findOwnedChecklistItem(user, itemId)
    if (!item)
      return jsonResponse({ error: 'Checklist item not found' }, 404)

    const card = await findOwnedCard(user, item.card_id)
    await db.unsafe('DELETE FROM card_checklists WHERE id = ?', [item.id])
    if (card)
      publishWorkspaceEvent({ type: 'checklist.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true })
  },
})
