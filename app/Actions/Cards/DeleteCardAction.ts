import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { canManageWorkspace, currentUser, findOwnedCard, jsonResponse, recordActivity } from '../../Support/access'
import { deleteCardInTx } from '../../Support/board-data'
import { compactLane } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'DeleteCardAction',
  description: 'DELETE /cards/:cardId',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card)
      return jsonResponse({ error: 'Card not found' }, 404)
    if (!await canManageWorkspace(user.id, card.workspace_id, user.selectedTeamId))
      return jsonResponse({ error: 'Workspace administrator access required to permanently delete issues.' }, 403)

    const res = await db.transaction(async () => {
      await recordActivity({
        workspaceId: card.workspace_id,
        boardId: card.board_id,
        cardId: null,
        actorUserId: user.id,
        actorName: user.name,
        action: 'card.deleted',
        summary: `Deleted ${card.card_key}: ${card.title}`,
      })
      await deleteCardInTx(card.id)
      await compactLane(card.column_id, card.board_id)
      return jsonResponse({ ok: true })
    })

    publishWorkspaceEvent({ type: 'card.deleted', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return res
  },
})
