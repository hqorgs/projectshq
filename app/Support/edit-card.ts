import { db } from '@stacksjs/database'
import { pushCardToGitHub, getWorkspaceConnection } from '../Services/GitHub/sync'
import { currentUser, findOwnedCard, jsonResponse, readJsonBody, recordActivity, resolveCompletedAt } from './access'
import { hasParentCycle } from './board-data'
import { first, invalid, placeCard, validateCardFields } from './cards'
import { publishWorkspaceEvent } from './events'
import { MAX_TEXT_FIELD } from './input'
import { formatUpdatedCard } from './presenters'

// Editing and moving share one revision check, so neither can overwrite the other.
export async function editCard(request: any, move: boolean) {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const input = await readJsonBody(request)
  const body = move ? { column_id: input.column_id ?? null, position: input.position ?? 0, revision: input.revision } : input
  const result = await db.transaction(async () => {
    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card || card.is_archived)
      return jsonResponse({ error: 'Card not found' }, 404)
    if (body.skip_github_push !== undefined && typeof body.skip_github_push !== 'boolean')
      return invalid('skip_github_push', 'Use true or false for this edit.')
    if (!Number.isSafeInteger(body.revision))
      return invalid('revision', 'Supply the revision returned with the card.')
    if (body.revision !== card.revision)
      return jsonResponse({ error: 'This card has changed. Reload it before saving.', revision: card.revision }, 409)
    const error = await validateCardFields(card.board_id, body, card.sprint_id)
    if (error)
      return error
    // Every check comes before the first write: returning a response commits what is already written.
    let nextParentId = card.parent_card_id ?? null
    if (body.parent_card_id !== undefined) {
      if (body.parent_card_id === null || body.parent_card_id === '') {
        nextParentId = null
      }
      else {
        const pid = Number(body.parent_card_id)
        if (!Number.isSafeInteger(pid) || pid <= 0 || pid === card.id)
          return invalid('parent_card_id', 'Choose another issue as parent.')
        const parent = await findOwnedCard(user, pid)
        if (!parent || parent.workspace_id !== card.workspace_id || parent.is_archived)
          return invalid('parent_card_id', 'Active parent issue not found in workspace.')
        if (await hasParentCycle(card.id, pid))
          return invalid('parent_card_id', 'Cannot create a circular parent issue hierarchy.')
        nextParentId = pid
      }
    }
    const col = Number(body.column_id ?? card.column_id)
    const changedLane = col !== card.column_id
    if (changedLane || move)
      await placeCard(card, col, Number(body.position ?? 0))
    const push = Boolean(card.github_issue_number && body.skip_github_push !== true
      && (!move || changedLane) && (await getWorkspaceConnection(card.workspace_id))?.auto_push_enabled)
    const assigneeId = body.assignee_user_id !== undefined ? body.assignee_user_id : body.assignee_name !== undefined && body.assignee_name !== card.assignee_name ? null : card.assignee_user_id
    const assignee = body.assignee_name !== undefined ? String(body.assignee_name ?? '').trim().slice(0, 120) || null : body.assignee_user_id === null ? null : card.assignee_name
    const now = new Date().toISOString()
    const destCol = await first('SELECT name, state_category, github_state_mapping FROM board_columns WHERE id = ?', [col])
    const nextCompletedAt = changedLane ? resolveCompletedAt(destCol, card.completed_at, now) : (card.completed_at ?? null)
    const updated = move
      ? await first(`UPDATE cards SET completed_at = ?, updated_at = ?,
          github_sync_status = ?, revision = revision + 1 WHERE id = ? AND revision = ? RETURNING *`, [
          nextCompletedAt, now, push ? 'pending_push' : card.github_sync_status, card.id, card.revision,
        ])
      : await first(`UPDATE cards SET title = ?, description = ?, priority = ?, card_type = ?, sprint_id = ?,
          story_points = ?, due_date = ?, assignee_name = ?, assignee_user_id = ?, labels_json = ?, parent_card_id = ?, completed_at = ?, updated_at = ?,
          github_sync_status = ?, revision = revision + 1 WHERE id = ? AND revision = ? RETURNING *`, [
          typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 255) : card.title,
          body.description === undefined ? card.description : String(body.description ?? '').slice(0, MAX_TEXT_FIELD),
          ['urgent', 'high', 'medium', 'low'].includes(body.priority) ? body.priority : card.priority,
          body.card_type ?? card.card_type,
          body.sprint_id === undefined ? card.sprint_id : body.sprint_id || null,
          body.story_points === undefined ? card.story_points : body.story_points === '' ? null : body.story_points,
          body.due_date === undefined ? card.due_date : body.due_date || null,
          assignee, assigneeId, body.labels === undefined ? card.labels_json : JSON.stringify(body.labels),
          nextParentId, nextCompletedAt, now, push ? 'pending_push' : card.github_sync_status, card.id, card.revision,
        ])
    if (!updated)
      throw new Error('Concurrent card update')
    if (changedLane) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorUserId: user.id, actorName: user.name, action: 'card.moved', summary: `Moved ${card.card_key} to ${destCol?.name || 'column'}.`,
        metadata: { field: 'column_id', from: card.column_id, to: col, to_name: destCol?.name } })
    }
    if (updated.priority !== card.priority) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorUserId: user.id, actorName: user.name, action: 'card.priority_changed', summary: `Set priority on ${card.card_key} to ${updated.priority}.`,
        metadata: { field: 'priority', from: card.priority, to: updated.priority } })
    }
    if ((updated.assignee_name || null) !== (card.assignee_name || null)) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorUserId: user.id, actorName: user.name, action: 'card.assigned', summary: updated.assignee_name ? `Assigned ${card.card_key} to ${updated.assignee_name}.` : `Unassigned ${card.card_key}.`,
        metadata: { field: 'assignee', from: card.assignee_name || null, to: updated.assignee_name || null } })
    }
    if ((updated.sprint_id || null) !== (card.sprint_id || null)) {
      const sp = updated.sprint_id ? await first('SELECT name FROM sprints WHERE id = ?', [updated.sprint_id]) : null
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorUserId: user.id, actorName: user.name, action: 'card.sprint_changed', summary: sp?.name ? `Added ${card.card_key} to ${sp.name}.` : `Removed ${card.card_key} from cycle.`,
        metadata: { field: 'sprint_id', from: card.sprint_id || null, to: updated.sprint_id || null } })
    }
    if ((updated.due_date || null) !== (card.due_date || null)) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorUserId: user.id, actorName: user.name, action: 'card.due_date_changed', summary: updated.due_date ? `Set due date on ${card.card_key} to ${String(updated.due_date).slice(0, 10)}.` : `Cleared due date on ${card.card_key}.`,
        metadata: { field: 'due_date', from: card.due_date || null, to: updated.due_date || null } })
    }
    if ((updated.story_points ?? null) !== (card.story_points ?? null)) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorUserId: user.id, actorName: user.name, action: 'card.estimate_changed', summary: updated.story_points != null ? `Estimated ${card.card_key} at ${updated.story_points} pts.` : `Cleared estimate on ${card.card_key}.`,
        metadata: { field: 'story_points', from: card.story_points ?? null, to: updated.story_points ?? null } })
    }
    if ((updated.labels_json || '[]') !== (card.labels_json || '[]')) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorUserId: user.id, actorName: user.name, action: 'card.labels_changed', summary: `Updated labels on ${card.card_key}.`,
        metadata: { field: 'labels' } })
    }
    return { updated, push, changedLane, workspaceId: card.workspace_id }
  })
  if (result instanceof Response)
    return result
  let { updated } = result
  let githubError: string | null = null
  if (result.push) {
    try {
      updated = (await pushCardToGitHub(updated.id, { actorName: user.name, expectedRevision: updated.revision })).card
    }
    catch (err) {
      githubError = err instanceof Error ? err.message : 'GitHub sync failed'
      updated = await findOwnedCard(user, updated.id) ?? updated
    }
  }
  publishWorkspaceEvent({
    type: result.changedLane ? 'card.moved' : 'card.updated',
    workspaceId: result.workspaceId,
    boardId: updated.board_id,
    cardId: updated.id,
    actorUserId: user.id,
    actorName: user.name,
  })
  return jsonResponse({ card: await formatUpdatedCard(updated), githubError, pushed: result.push && !githubError })
}
