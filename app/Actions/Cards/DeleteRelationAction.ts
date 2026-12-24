import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedCard, jsonResponse, recordActivity } from '../../Support/access'
import { hydrateCardRelations } from '../../Support/board-data'
import { first } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'DeleteRelationAction',
  description: 'DELETE /cards/:cardId/relations/:relationId',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card)
      return jsonResponse({ error: 'Card not found' }, 404)

    const relId = Number(request.params?.relationId)
    if (!Number.isSafeInteger(relId) || relId <= 0)
      return jsonResponse({ error: 'Relation not found' }, 404)

    const existing = await first(
      'SELECT id, relation_type FROM card_relations WHERE id = ? AND (source_card_id = ? OR target_card_id = ?) LIMIT 1',
      [relId, card.id, card.id],
    )
    if (!existing)
      return jsonResponse({ error: 'Relation not found' }, 404)

    await db.unsafe(
      'DELETE FROM card_relations WHERE id = ? AND (source_card_id = ? OR target_card_id = ?)',
      [relId, card.id, card.id],
    )
    await recordActivity({
      workspaceId: card.workspace_id,
      boardId: card.board_id,
      cardId: card.id,
      actorUserId: user.id,
      actorName: user.name,
      action: 'card.relation_removed',
      summary: `Removed ${String(existing.relation_type || 'issue').replace('_', ' ')} relation on ${card.card_key}.`,
    })
    publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, relations: await hydrateCardRelations(card.id) })
  },
})
