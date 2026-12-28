import { Action } from '@stacksjs/actions/runtime'
import { currentUser, findOwnedCard, jsonResponse, readJsonBody } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { first, invalid } from '../../Support/cards'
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
    let until = new Date(Date.now() + 24 * 3600_000).toISOString()
    if (body.until !== undefined && body.until !== null && body.until !== '') {
      if (typeof body.until !== 'string')
        return invalid('until', 'Use a valid ISO date or timestamp.')
      const rawUntil = body.until.trim()
      if (/^\d{4}-\d{2}-\d{2}$/.test(rawUntil)) {
        const dateCheck = await checkInput<{ until: string }>({ until: rawUntil }, { until: 'IsoDate' })
        if (!dateCheck.ok)
          return invalid('until', dateCheck.message)
        until = `${dateCheck.value.until}T00:00:00.000Z`
      }
      else {
        const parsed = Date.parse(rawUntil)
        if (!Number.isFinite(parsed))
          return invalid('until', 'Use a valid ISO date or timestamp.')
        until = new Date(parsed).toISOString()
      }
    }
    const updated = await first('UPDATE cards SET snoozed_until = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *', [until, new Date().toISOString(), card.id])
    publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, card: await formatUpdatedCard(updated) })
  },
})
