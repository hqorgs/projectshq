import { Action } from '@stacksjs/actions/runtime'
import { currentUser, findOwnedCard, jsonResponse, readJsonBody } from '../../Support/access'
import { first } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'
import { formatUpdatedCard } from '../../Support/presenters'

export default new Action({
  name: 'SnoozeCardAction',
  description: 'POST /triage/:cardId/snooze',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card || card.is_archived)
      return jsonResponse({ error: 'Card not found' }, 404)

    const body = await readJsonBody(request)
    const until = typeof body.until === 'string' && Number.isFinite(Date.parse(body.until))
      ? new Date(body.until).toISOString()
      : new Date(Date.now() + 24 * 3600_000).toISOString()
    const updated = await first('UPDATE cards SET snoozed_until = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *', [until, new Date().toISOString(), card.id])
    publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, card: await formatUpdatedCard(updated) })
  },
})
