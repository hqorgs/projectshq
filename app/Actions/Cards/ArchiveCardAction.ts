import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedCard, jsonResponse, readJsonBody, recordActivity } from '../../Support/access'
import { compactLane, first } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'
import { formatUpdatedCard } from '../../Support/presenters'

export default new Action({
  name: 'ArchiveCardAction',
  description: 'POST /cards/:cardId/archive',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card)
      return jsonResponse({ error: 'Card not found' }, 404)

    const body = await readJsonBody(request)
    const targetArchive = body.archive === false ? false : true
    const expectedRevision = body.revision
    if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision !== card.revision))
      return jsonResponse({ error: 'This card has changed. Reload it before saving.', revision: card.revision }, 409)
    if (Boolean(card.is_archived) === targetArchive)
      return jsonResponse({ ok: true, card: await formatUpdatedCard(card) })

    const now = new Date().toISOString()
    const updated = await db.transaction(async () => {
      let row: any

      if (targetArchive) {
        row = expectedRevision !== undefined
          ? await first(
              'UPDATE cards SET is_archived = 1, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ? RETURNING *',
              [now, card.id, expectedRevision],
            )
          : await first(
              'UPDATE cards SET is_archived = 1, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *',
              [now, card.id],
            )
        if (!row)
          return null
        await compactLane(card.column_id, card.board_id)
      }
      else {
        const posRow = await first<{ pos: number }>(
          'SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE board_id = ? AND column_id = ? AND is_archived = 0',
          [card.board_id, card.column_id],
        )
        row = expectedRevision !== undefined
          ? await first(
              'UPDATE cards SET is_archived = 0, position = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ? RETURNING *',
              [Number(posRow?.pos ?? 0), now, card.id, expectedRevision],
            )
          : await first(
              'UPDATE cards SET is_archived = 0, position = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *',
              [Number(posRow?.pos ?? 0), now, card.id],
            )
        if (!row)
          return null
        await compactLane(card.column_id, card.board_id)
      }

      await recordActivity({
        workspaceId: card.workspace_id,
        boardId: card.board_id,
        cardId: card.id,
        actorUserId: user.id,
        actorName: user.name,
        action: targetArchive ? 'card.archived' : 'card.unarchived',
        summary: targetArchive ? `Archived ${card.card_key}.` : `Restored ${card.card_key} from archive.`,
      })
      return row
    })
    if (!updated) {
      const latest = await first<{ revision: number }>('SELECT revision FROM cards WHERE id = ?', [card.id])
      return jsonResponse({ error: 'This card has changed. Reload it before saving.', revision: latest?.revision ?? null }, 409)
    }
    publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, card: await formatUpdatedCard(updated) })
  },
})
