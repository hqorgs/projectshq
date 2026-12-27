import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedCard, jsonResponse, readJsonBody, recordActivity } from '../../Support/access'
import { compactLane, first, invalid, placeCard, rows } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'
import { formatUpdatedCard } from '../../Support/presenters'

export default new Action({
  name: 'MarkDuplicateAction',
  description: 'POST /triage/:cardId/duplicate',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card || card.is_archived)
      return jsonResponse({ error: 'Card not found' }, 404)

    const body = await readJsonBody(request)
    const targetId = Number(body.duplicate_of_card_id)
    if (!Number.isSafeInteger(targetId) || targetId <= 0 || targetId === card.id)
      return invalid('duplicate_of_card_id', 'Select the original issue to link as duplicate.')

    const target = await findOwnedCard(user, targetId)
    if (!target || target.workspace_id !== card.workspace_id)
      return jsonResponse({ error: 'Target card not found' }, 404)

    const now = new Date().toISOString()
    const cols = await rows<any>('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [card.board_id])
    const canceledCol = cols.find(c => c.state_category === 'canceled')
    const updated = await db.transaction(async () => {
      await db.unsafe(
        'INSERT OR IGNORE INTO card_relations (source_card_id, target_card_id, relation_type, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
        [card.id, target.id, 'duplicate_of', user.id, now],
      )
      let row: any

      if (canceledCol) {
        if (Number(canceledCol.id) !== Number(card.column_id))
          await placeCard(card, Number(canceledCol.id), 0)
        row = await first('UPDATE cards SET column_id = ?, completed_at = NULL, snoozed_until = NULL, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *', [canceledCol.id, now, card.id])
      }
      else {
        row = await first('UPDATE cards SET is_archived = 1, snoozed_until = NULL, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *', [now, card.id])
        await compactLane(card.column_id, card.board_id)
      }

      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name, action: 'triage.duplicate', summary: `Marked ${card.card_key} as duplicate of ${target.card_key}` })
      return row
    })
    publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, card: await formatUpdatedCard(updated) })
  },
})
