import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedCard, jsonResponse, readJsonBody, recordActivity } from '../../Support/access'
import { allocateCardKey, first, rows } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'
import { formatCard } from '../../Support/presenters'

export default new Action({
  name: 'CloneCardAction',
  description: 'POST /cards/:cardId/clone',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const source = await findOwnedCard(user, Number(request.params?.cardId))
    if (!source)
      return jsonResponse({ error: 'Card not found' }, 404)

    const body = await readJsonBody(request)
    const includeChecklists = body.include_checklists !== false
    const title = typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, 255)
      : `${source.title} (Copy)`.slice(0, 255)
    const board = await first('SELECT * FROM boards WHERE id = ?', [source.board_id])
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)

    const cloned = await db.transaction(async () => {
      const now = new Date().toISOString()
      const cardKey = await allocateCardKey(board)
      const maxRow = await first<{ pos: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE board_id = ? AND column_id = ? AND is_archived = 0', [source.board_id, source.column_id])
      const pos = Number(maxRow?.pos ?? 0)
      const inserted = await first(
        `INSERT INTO cards (
          board_id, column_id, sprint_id, card_key, title, description, priority, card_type, position,
          story_points, due_date, assignee_name, assignee_avatar, assignee_user_id, labels_json, cover_color,
          is_archived, github_is_pr, github_sync_status, revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'local', 1, ?, ?) RETURNING *`,
        [
          source.board_id,
          source.column_id,
          source.sprint_id ?? null,
          cardKey,
          title,
          source.description ?? null,
          source.priority || 'medium',
          source.card_type || 'task',
          pos,
          source.story_points ?? null,
          source.due_date ?? null,
          source.assignee_name ?? null,
          source.assignee_avatar ?? null,
          source.assignee_user_id ?? null,
          source.labels_json || '[]',
          source.cover_color ?? null,
          now,
          now,
        ],
      )
      const checklistItems: any[] = []

      if (includeChecklists) {
        const srcItems = await rows<any>('SELECT title, position FROM card_checklists WHERE card_id = ? ORDER BY position ASC, id ASC', [source.id])

        for (const item of srcItems) {
          const created = await first(
            'INSERT INTO card_checklists (card_id, title, is_completed, position, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?) RETURNING *',
            [inserted.id, item.title, item.position, now, now],
          )
          checklistItems.push(created)
        }
      }

      await recordActivity({
        workspaceId: source.workspace_id,
        boardId: source.board_id,
        cardId: inserted.id,
        actorUserId: user.id,
        actorName: user.name,
        action: 'card.created',
        summary: `Cloned ${source.card_key} into ${cardKey}: ${title}`,
      })
      return { inserted, checklistItems }
    })

    publishWorkspaceEvent({
      type: 'card.created',
      workspaceId: source.workspace_id,
      boardId: source.board_id,
      cardId: cloned.inserted.id,
      actorUserId: user.id,
      actorName: user.name,
    })
    return jsonResponse({
      card: formatCard(cloned.inserted, { done: 0, total: cloned.checklistItems.length }, 0),
      checklists: cloned.checklistItems.map(i => ({ ...i, is_completed: Boolean(i.is_completed) })),
    }, 201)
  },
})
