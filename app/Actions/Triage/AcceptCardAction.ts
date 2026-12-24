import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedCard, jsonResponse, readJsonBody, recordActivity, resolveCompletedAt } from '../../Support/access'
import { first, placeCard, rows, validateCardFields } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'
import { formatUpdatedCard } from '../../Support/presenters'

export default new Action({
  name: 'AcceptCardAction',
  description: 'POST /triage/:cardId/accept',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card || card.is_archived)
      return jsonResponse({ error: 'Card not found' }, 404)

    const body = await readJsonBody(request)
    const fieldErr = await validateCardFields(card.board_id, body, card.sprint_id)
    if (fieldErr)
      return fieldErr

    const cols = await rows<any>('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [card.board_id])
    const dest = (body.column_id && cols.find(c => Number(c.id) === Number(body.column_id)))
      || cols.find(c => c.state_category === 'unstarted' || c.state_category === 'backlog')
      || cols.find(c => c.state_category !== 'triage')
      || cols[0]
    if (!dest)
      return jsonResponse({ error: 'Board has no destination column' }, 400)

    const priority = ['urgent', 'high', 'medium', 'low'].includes(String(body.priority)) ? String(body.priority) : card.priority
    const nextSprintId = body.sprint_id === undefined ? card.sprint_id : (body.sprint_id || null)
    const nextAssigneeId = body.assignee_user_id !== undefined ? body.assignee_user_id : card.assignee_user_id
    const nextAssigneeName = body.assignee_name !== undefined
      ? (String(body.assignee_name ?? '').trim().slice(0, 120) || null)
      : (body.assignee_user_id === null ? null : card.assignee_name)
    const now = new Date().toISOString()
    const nextCompletedAt = resolveCompletedAt(dest, card.completed_at, now)
    const updated = await db.transaction(async () => {
      if (Number(dest.id) !== Number(card.column_id))
        await placeCard(card, Number(dest.id), 0)
      const row = await first(
        'UPDATE cards SET column_id = ?, priority = ?, sprint_id = ?, assignee_user_id = ?, assignee_name = ?, completed_at = ?, snoozed_until = NULL, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *',
        [dest.id, priority, nextSprintId, nextAssigneeId, nextAssigneeName, nextCompletedAt, now, card.id],
      )
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name, action: 'triage.accepted', summary: `Accepted ${card.card_key} into ${dest.name}` })
      return row
    })
    publishWorkspaceEvent({ type: 'card.moved', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, card: await formatUpdatedCard(updated) })
  },
})
