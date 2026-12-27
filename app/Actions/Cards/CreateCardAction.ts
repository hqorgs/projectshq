import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { pushCardToGitHub } from '../../Services/GitHub/sync'
import { currentUser, findOwnedBoard, findOwnedCard, jsonResponse, readJsonBody, recordActivity, resolveCompletedAt } from '../../Support/access'
import { allocateCardKey, first, invalid, validateCardFields } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'
import { MAX_TEXT_FIELD } from '../../Support/input'
import { formatCard, safeJsonArray } from '../../Support/presenters'

export default new Action({
  name: 'CreateCardAction',
  description: 'POST /boards/:boardId/cards',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const board = await findOwnedBoard(user, Number(request.params?.boardId))
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)

    const body = await readJsonBody(request)
    if (body.post_to_github !== undefined && typeof body.post_to_github !== 'boolean')
      return invalid('post_to_github', 'Choose whether to publish this card.')

    const rawTitle = String(body.title || '').trim().slice(0, 255)
    if (!rawTitle)
      return jsonResponse({ error: 'Card title is required' }, 400)

    let card = await db.transaction(async () => {
      let tpl: any = null

      if (body.template_id != null && body.template_id !== '') {
        const tplId = Number(body.template_id)
        if (Number.isSafeInteger(tplId) && tplId > 0)
          tpl = await first('SELECT * FROM board_templates WHERE id = ? AND board_id = ?', [tplId, board.id])
      }

      const prefix = tpl?.title_prefix ? String(tpl.title_prefix).trim() : ''
      const title = (prefix && !rawTitle.toLowerCase().startsWith(prefix.toLowerCase()) ? `${prefix} ${rawTitle}` : rawTitle).slice(0, 255)

      const columns = ((await db.unsafe('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [board.id])) as unknown as any[]) ?? []
      if (columns.length === 0)
        return jsonResponse({ error: 'Board has no columns' }, 400)

      const columnId = Number(body.column_id) && columns.some(c => Number(c.id) === Number(body.column_id))
        ? Number(body.column_id)
        : Number(columns[0].id)

      const invalidFields = await validateCardFields(board.id, body)
      if (invalidFields)
        return invalidFields

      let parentCardId: number | null = null

      if (body.parent_card_id != null && body.parent_card_id !== '') {
        const pid = Number(body.parent_card_id)
        if (!Number.isSafeInteger(pid) || pid <= 0)
          return invalid('parent_card_id', 'Invalid parent issue.')

        const parent = await findOwnedCard(user, pid)
        if (!parent || parent.workspace_id !== board.workspace_id || parent.is_archived)
          return invalid('parent_card_id', 'Active parent issue not found in workspace.')

        parentCardId = pid
      }

      const cardKey = await allocateCardKey(board)
      const posRow = ((await db.unsafe('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE board_id = ? AND column_id = ?', [board.id, columnId])) as unknown as Array<{ pos: number }>)[0]
      const priority = ['urgent', 'high', 'medium', 'low'].includes(String(body.priority))
        ? String(body.priority)
        : (tpl && ['urgent', 'high', 'medium', 'low'].includes(String(tpl.default_priority)) ? String(tpl.default_priority) : 'medium')
      const cardType = body.card_type ?? tpl?.default_card_type ?? 'task'
      const bodyLabels = safeJsonArray(body.labels)
      const labels = bodyLabels.length > 0 ? bodyLabels : (tpl ? safeJsonArray(tpl.labels_json) : [])
      const description = (typeof body.description === 'string' && body.description.trim()
        ? body.description
        : (typeof body.description === 'string' && !tpl ? body.description : String(tpl?.description ?? ''))).slice(0, MAX_TEXT_FIELD)
      const sprintId = body.sprint_id ? Number(body.sprint_id) : null
      const storyPoints = body.story_points !== undefined && body.story_points !== null && body.story_points !== '' ? Math.max(0, Number(body.story_points)) : null
      const dueDate = typeof body.due_date === 'string' && body.due_date.trim() ? body.due_date.trim().slice(0, 40) : null
      const assignee = typeof body.assignee_name === 'string' && body.assignee_name.trim() ? body.assignee_name.trim().slice(0, 120) : null
      const now = new Date().toISOString()
      const targetCol = columns.find(c => Number(c.id) === columnId)
      const initialCompletedAt = resolveCompletedAt(targetCol, null, now)
      const card = await first(
        `INSERT INTO cards (
           board_id, column_id, sprint_id, parent_card_id, card_key, title, description, priority, card_type, position,
           story_points, due_date, assignee_name, assignee_user_id, labels_json, completed_at, is_archived, github_is_pr,
           github_sync_status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'local', ?, ?) RETURNING *`,
        [
          board.id,
          columnId,
          sprintId,
          parentCardId,
          cardKey,
          title,
          description,
          priority,
          cardType,
          Number(posRow?.pos ?? 0),
          storyPoints,
          dueDate,
          assignee,
          body.assignee_user_id ?? null,
          JSON.stringify(labels),
          initialCompletedAt,
          now,
          now,
        ],
      )
      const checklistTitles = Array.isArray(body.checklist)
        ? body.checklist.map((s: any) => String(s || '').trim()).filter(Boolean).slice(0, 25)
        : (tpl ? safeJsonArray(tpl.checklist_json).map((s: any) => String(s || '').trim()).filter(Boolean).slice(0, 25) : [])

      for (let idx = 0; idx < checklistTitles.length; idx++) {
        await db.unsafe(
          'INSERT INTO card_checklists (card_id, title, is_completed, position, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?)',
          [card.id, checklistTitles[idx]!.slice(0, 255), idx, now, now],
        )
      }

      await recordActivity({
        workspaceId: board.workspace_id,
        boardId: board.id,
        cardId: card.id,
        actorUserId: user.id,
        actorName: user.name,
        action: 'card.created',
        summary: `Created ${cardKey}: ${title}`,
      })
      return card
    })
    if (card instanceof Response)
      return card

    let githubError: string | null = null

    if (body.post_to_github === true) {
      try {
        const pushed = await pushCardToGitHub(card.id, {
          expectedRevision: card.revision,
          targetRepo: body.github_repo || board.github_repo_full_name || null,
          actorName: user.name,
        })
        card = pushed.card
      }
      catch (err) {
        githubError = err instanceof Error ? err.message : 'Could not post issue to GitHub'
      }
    }

    publishWorkspaceEvent({ type: 'card.created', workspaceId: board.workspace_id, boardId: board.id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ card: formatCard(card), githubError }, 201)
  },
})
