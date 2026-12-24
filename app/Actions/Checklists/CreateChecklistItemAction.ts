import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedCard, jsonResponse, readJsonBody } from '../../Support/access'
import { first } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'CreateChecklistItemAction',
  description: 'POST /cards/:cardId/checklists',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card)
      return jsonResponse({ error: 'Card not found' }, 404)

    const body = await readJsonBody(request)
    const title = String(body.title || '').trim().slice(0, 255)
    if (!title)
      return jsonResponse({ error: 'Checklist title is required' }, 400)

    const posRow = ((await db.unsafe('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM card_checklists WHERE card_id = ?', [card.id])) as unknown as Array<{ pos: number }>)[0]
    const now = new Date().toISOString()
    const item = await first(
      'INSERT INTO card_checklists (card_id, title, is_completed, position, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?) RETURNING *',
      [card.id, title, Number(posRow?.pos ?? 0), now, now],
    )
    publishWorkspaceEvent({ type: 'checklist.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ item: { ...item, is_completed: Boolean(item.is_completed) } }, 201)
  },
})
