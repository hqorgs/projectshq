import type { BulkResult } from '../../../resources/shared/contracts'
import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { getWorkspaceConnection, pushCardToGitHub } from '../../Services/GitHub/sync'
import { canManageWorkspace, currentUser, jsonResponse, readJsonBody, recordActivity, resolveCompletedAt } from '../../Support/access'
import { deleteCardInTx } from '../../Support/board-data'
import { compactLane, first, invalid, rows, validateCardFields } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'
import { sanitizeLabelList } from '../../Support/input'
import { safeJsonArray } from '../../Support/presenters'

export default new Action({
  name: 'BulkUpdateCardsAction',
  description: 'POST /cards/bulk',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const body = await readJsonBody(request)
    const rawIds = Array.isArray(body.ids) ? body.ids : (Array.isArray(body.card_ids) ? body.card_ids : [])
    const ids = [...new Set<number>(rawIds.map(Number))]
    if (!ids.length || ids.length > 100 || ids.some(id => !Number.isSafeInteger(id) || id <= 0))
      return invalid('ids', 'Select between 1 and 100 distinct cards.')

    const changedIds: number[] = []
    const skippedIds: number[] = []
    const errors: string[] = []
    const pushes: { id: number, revision: number }[] = []
    // Every board that changed, with its workspace: a selection can span several.
    const touchedBoards = new Map<number, number>()
    const connCache = new Map<number, Awaited<ReturnType<typeof getWorkspaceConnection>>>()
    const failure = await db.transaction(async () => {
      const selectedTeam = user.selectedTeamId ?? null
      const prefetched = await rows<any>(
        `SELECT c.*, b.workspace_id, w.owner_id, w.team_id
           FROM cards c
           JOIN boards b ON b.id = c.board_id AND b.is_archived = 0
           JOIN workspaces w ON w.id = b.workspace_id
          WHERE c.id IN (SELECT value FROM json_each(?))
            AND (
              (w.team_id IS NULL AND w.owner_id = ?)
              OR EXISTS (
                SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id
                WHERE tm.team_id = w.team_id AND tm.user_id = ?
                  AND tm.status = 'active' AND t.status = 'active'
              )
            )
            AND (? IS NULL OR w.team_id = ?)`,
        [JSON.stringify(ids), user.id, user.id, selectedTeam, selectedTeam],
      )
      const cardById = new Map<number, any>(prefetched.map(c => [Number(c.id), c]))
      const batch = []
      const validatedKeys = new Set<string>()
      const hasSprintChange = body.sprint_id != null && body.sprint_id !== ''

      for (const id of ids) {
        const card = cardById.get(id)

        if (!card || (card.is_archived && body.archive !== false)) {
          skippedIds.push(id)
          continue
        }

        const valKey = hasSprintChange ? `${card.board_id}:${card.sprint_id ?? ''}` : String(card.board_id)
        if (!validatedKeys.has(valKey)) {
          const error = await validateCardFields(card.board_id, body, card.sprint_id)
          if (error)
            return error
          validatedKeys.add(valKey)
        }

        batch.push(card)
      }

      const now = new Date().toISOString()
      const lanes = new Map<number, number>()
      const nextLanePos = new Map<number, number>()
      const addLabels = sanitizeLabelList(body.add_labels)
      const removeLabelSet = new Set<string>(
        Array.isArray(body.remove_labels) ? body.remove_labels.map((s: any) => String(s || '').trim().toLowerCase()).filter(Boolean) : [],
      )
      const labelsTouched = addLabels.length > 0 || removeLabelSet.size > 0
      const destColCache = new Map<number, any>()

      for (const card of batch) {
        if (body.delete === true) {
          if (!await canManageWorkspace(user.id, card.workspace_id, user.selectedTeamId)) {
            skippedIds.push(card.id)
            continue
          }

          lanes.set(card.column_id, card.board_id)
          await deleteCardInTx(card.id)
          touchedBoards.set(card.board_id, card.workspace_id)
          changedIds.push(card.id)
          continue
        }

        const col = Number(body.column_id ?? card.column_id)
        const archive = body.archive === true ? true : body.archive === false ? false : Boolean(card.is_archived)
        const moved = !archive && col !== card.column_id
        if (!connCache.has(card.workspace_id))
          connCache.set(card.workspace_id, await getWorkspaceConnection(card.workspace_id))
        // A restored card joins the end of its lane, as it does when restored on its own.
        const placed = moved || (!archive && Boolean(card.is_archived))
        let nextPos = card.position

        if (placed) {
          if (!nextLanePos.has(col)) {
            const maxRow = await first<{ pos: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE board_id = ? AND column_id = ? AND is_archived = 0', [card.board_id, col])
            nextLanePos.set(col, Number(maxRow?.pos ?? 0))
          }

          nextPos = nextLanePos.get(col)!
          nextLanePos.set(col, nextPos + 1)
          lanes.set(card.column_id, card.board_id)
          lanes.set(col, card.board_id)
        }

        if (archive)
          lanes.set(card.column_id, card.board_id)
        if (!destColCache.has(col))
          destColCache.set(col, await first('SELECT state_category, github_state_mapping FROM board_columns WHERE id = ?', [col]))
        const destCol = destColCache.get(col)
        const nextCompletedAt = moved ? resolveCompletedAt(destCol, card.completed_at, now) : (card.completed_at ?? null)
        const nextAssigneeName = body.assignee_name !== undefined
          ? (String(body.assignee_name ?? '').trim().slice(0, 120) || null)
          : (body.assignee_user_id === null ? null : card.assignee_name)
        // A new name without its account must not stay linked to the previous person.
        const nextAssigneeId = body.assignee_user_id !== undefined
          ? body.assignee_user_id
          : (nextAssigneeName ?? null) !== (card.assignee_name ?? null) ? null : card.assignee_user_id
        const reassigned = (nextAssigneeId ?? null) !== (card.assignee_user_id ?? null) || (nextAssigneeName ?? null) !== (card.assignee_name ?? null)
        let nextLabelsJson = card.labels_json || '[]'

        if (addLabels.length || removeLabelSet.size) {
          const curLabels = safeJsonArray(card.labels_json).filter((l: any) => !removeLabelSet.has(String(l?.name || '').toLowerCase()))
          const curNames = new Set(curLabels.map((l: any) => String(l?.name || '').toLowerCase()))

          for (const al of addLabels) {
            if (!curNames.has(al.name.toLowerCase())) {
              curLabels.push(al)
              curNames.add(al.name.toLowerCase())
            }
          }

          nextLabelsJson = JSON.stringify(curLabels)
        }

        const nextDueDate = body.due_date === undefined ? card.due_date : (body.due_date || null)
        const nextPriority = ['urgent', 'high', 'medium', 'low'].includes(body.priority) ? body.priority : card.priority
        const nextSprintId = body.sprint_id === undefined ? card.sprint_id : body.sprint_id || null
        // Whatever the issue on GitHub shows: its state and labels, assignee and milestone.
        const visibleOnGitHub = moved || reassigned || nextLabelsJson !== (card.labels_json || '[]') || (nextSprintId ?? null) !== (card.sprint_id ?? null)
        const push = !archive && visibleOnGitHub && Boolean(card.github_issue_number && connCache.get(card.workspace_id)?.auto_push_enabled)
        const nextSyncStatus = push ? 'pending_push' : card.github_sync_status
        if (labelsTouched) {
          await db.unsafe(`UPDATE cards SET column_id = ?, position = ?, is_archived = ?, priority = ?, sprint_id = ?, assignee_user_id = ?, assignee_name = ?,
            due_date = ?, labels_json = ?, completed_at = ?, github_sync_status = ?,
            revision = revision + 1, updated_at = ? WHERE id = ?`, [
            col, nextPos, archive ? 1 : 0, nextPriority, nextSprintId,
            nextAssigneeId, nextAssigneeName, nextDueDate, nextLabelsJson, nextCompletedAt,
            nextSyncStatus, now, card.id,
          ])
        }
        else {
          // Omit `labels_json` when untouched so SQLite skips the `cards_fts_au` FTS5 trigger.
          await db.unsafe(`UPDATE cards SET column_id = ?, position = ?, is_archived = ?, priority = ?, sprint_id = ?, assignee_user_id = ?, assignee_name = ?,
            due_date = ?, completed_at = ?, github_sync_status = ?,
            revision = revision + 1, updated_at = ? WHERE id = ?`, [
            col, nextPos, archive ? 1 : 0, nextPriority, nextSprintId,
            nextAssigneeId, nextAssigneeName, nextDueDate, nextCompletedAt,
            nextSyncStatus, now, card.id,
          ])
        }
        if (push)
          pushes.push({ id: card.id, revision: card.revision + 1 })

        if (reassigned) {
          await recordActivity({
            workspaceId: card.workspace_id,
            boardId: card.board_id,
            cardId: card.id,
            actorUserId: user.id,
            actorName: user.name,
            action: 'card.assigned',
            summary: nextAssigneeName ? `Assigned ${card.card_key} to ${nextAssigneeName}` : `Unassigned ${card.card_key}`,
          })
        }

        touchedBoards.set(card.board_id, card.workspace_id)
        changedIds.push(card.id)
      }

      for (const [lane, laneBoardId] of lanes)
        await compactLane(lane, laneBoardId)

      if (changedIds.length > 0) {
        const boardByWorkspace = new Map([...touchedBoards].map(([boardId, workspaceId]) => [workspaceId, boardId]))

        for (const [workspaceId, boardId] of boardByWorkspace) {
          await recordActivity({
            workspaceId,
            boardId: touchedBoards.size > boardByWorkspace.size ? null : boardId,
            actorUserId: user.id,
            actorName: user.name,
            action: 'card.bulk_updated',
            summary: `Bulk updated ${changedIds.length} issue${changedIds.length === 1 ? '' : 's'}`,
          })
        }
      }
    })
    if (failure)
      return failure

    for (const { id, revision } of pushes) {
      try {
        await pushCardToGitHub(id, { actorName: user.name, expectedRevision: revision })
      }
      catch (err) {
        errors.push(`Card ${id}: ${err instanceof Error ? err.message : 'Sync failed'}`)
      }
    }

    for (const [boardId, workspaceId] of touchedBoards)
      publishWorkspaceEvent({ type: 'card.bulk', workspaceId, boardId, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, updated: changedIds.length, changedIds, skippedIds, errors } satisfies BulkResult)
  },
})
