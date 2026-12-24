import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedCard, jsonResponse, readJsonBody, recordActivity } from '../../Support/access'
import { hydrateCardRelations } from '../../Support/board-data'
import { first, invalid } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'CreateRelationAction',
  description: 'POST /cards/:cardId/relations',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card || card.is_archived)
      return jsonResponse({ error: 'Card not found' }, 404)

    const body = await readJsonBody(request)
    const targetId = Number(body.target_card_id)
    const relationType = String(body.relation_type || '').trim()
    if (!Number.isSafeInteger(targetId) || targetId <= 0 || targetId === card.id)
      return invalid('target_card_id', 'Choose another issue to link.')
    if (!['blocks', 'blocked_by', 'relates_to', 'duplicate_of'].includes(relationType))
      return invalid('relation_type', 'Choose blocks, blocked_by, relates_to, or duplicate_of.')

    const target = await findOwnedCard(user, targetId)
    if (!target || target.workspace_id !== card.workspace_id)
      return jsonResponse({ error: 'Target card not found' }, 404)

    const now = new Date().toISOString()
    // Canonicalize directional & symmetric relations and prevent cycles / duplicate loops.
    let sourceId = card.id
    let destId = target.id
    let storedType = relationType

    if (relationType === 'blocked_by') {
      sourceId = target.id
      destId = card.id
      storedType = 'blocks'
    }
    else if (relationType === 'relates_to' && sourceId > destId) {
      sourceId = target.id
      destId = card.id
    }

    if (storedType === 'blocks' || storedType === 'duplicate_of') {
      const reverse = await first(
        'SELECT id FROM card_relations WHERE source_card_id = ? AND target_card_id = ? AND relation_type = ? LIMIT 1',
        [destId, sourceId, storedType],
      )
      if (reverse)
        return jsonResponse({ error: storedType === 'blocks' ? 'Circular blocking relation is not allowed.' : 'Inverse duplicate relation already exists.' }, 409)
    }

    const existing = await first(
      'SELECT id FROM card_relations WHERE source_card_id = ? AND target_card_id = ? AND relation_type = ? LIMIT 1',
      [sourceId, destId, storedType],
    )
    if (existing)
      return jsonResponse({ relations: await hydrateCardRelations(card.id), duplicate: true }, 200)

    await db.unsafe(
      `INSERT INTO card_relations (source_card_id, target_card_id, relation_type, created_by, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [sourceId, destId, storedType, user.id, now],
    )
    await recordActivity({
      workspaceId: card.workspace_id,
      boardId: card.board_id,
      cardId: card.id,
      actorUserId: user.id,
      actorName: user.name,
      action: 'card.relation_added',
      summary: `Linked ${card.card_key} (${relationType.replace('_', ' ')}) ${target.card_key}.`,
      metadata: { target_card_id: target.id, relation_type: relationType },
    })
    publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ relations: await hydrateCardRelations(card.id) }, 201)
  },
})
