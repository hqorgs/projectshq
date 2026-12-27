import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedBoard, jsonResponse, readJsonBody, resolveCompletedAt } from '../../Support/access'
import { allocateCardKeys, first, invalid, rows } from '../../Support/cards'
import { parseCsvRows } from '../../Support/csv'
import { publishWorkspaceEvent } from '../../Support/events'
import { importedCard, MAX_IMPORTED_CARDS } from '../../Support/import'
import { MAX_TEXT_FIELD } from '../../Support/input'
import { formatCard } from '../../Support/presenters'

export default new Action({
  name: 'ImportCardsAction',
  description: 'POST /boards/:boardId/import',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const board = await findOwnedBoard(user, Number(request.params?.boardId))
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)

    const body = await readJsonBody(request)
    let incoming: Array<Record<string, any>> = []

    if (Array.isArray(body.issues)) {
      incoming = body.issues
    }
    else if (typeof body.csv === 'string' && body.csv.trim()) {
      const parsed = parseCsvRows(body.csv)
      if (parsed.length < 2)
        return invalid('csv', 'CSV must include a header row and at least one issue row.')

      const header = parsed[0]!.map(h => h.trim().toLowerCase())
      incoming = parsed.slice(1).map(row => Object.fromEntries(header.map((name, index) => [name, (row[index] ?? '').trim()])))
    }
    else {
      return invalid('issues', 'Provide either an issues array or a csv string.')
    }

    const cols = await rows<any>('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [board.id])
    if (!cols.length)
      return jsonResponse({ error: 'Board has no columns' }, 400)

    const colLookup = new Map<string, number>()
    const colById = new Map<number, any>()

    for (const c of cols) {
      const id = Number(c.id)
      colById.set(id, c)
      colLookup.set(String(c.name).toLowerCase(), id)
      colLookup.set(String(c.slug).toLowerCase(), id)
    }

    const titled = incoming
      .filter(item => item && typeof item === 'object')
      .map(importedCard)
      .filter(item => Boolean(item.title))
    const prepared = titled.slice(0, MAX_IMPORTED_CARDS)

    const created: any[] = []
    const now = new Date().toISOString()
    if (prepared.length > 0) {
      await db.transaction(async () => {
        const [keys, maxRows] = await Promise.all([
          allocateCardKeys(board, prepared.length),
          rows<{ column_id: number, pos: number }>(
            'SELECT column_id, COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE board_id = ? GROUP BY column_id',
            [board.id],
          ),
        ])
        const nextPosByCol = new Map<number, number>(maxRows.map(r => [Number(r.column_id), Number(r.pos ?? 0)]))

        for (let i = 0; i < prepared.length; i++) {
          const item = prepared[i]!
          const colId = colLookup.get(item.status.toLowerCase()) ?? Number(cols[0].id)
          const cardKey = keys[i]!
          const destCol = colById.get(colId)
          const initialCompletedAt = resolveCompletedAt(destCol, null, now)
          const pos = nextPosByCol.get(colId) ?? 0
          nextPosByCol.set(colId, pos + 1)
          const card = await first(
            `INSERT INTO cards (board_id, column_id, card_key, title, description, priority, card_type, position, story_points, due_date, labels_json, completed_at, is_archived, github_is_pr, github_sync_status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'local', ?, ?) RETURNING *`,
            [board.id, colId, cardKey, item.title, item.description.slice(0, MAX_TEXT_FIELD), item.priority, item.cardType, pos, item.storyPoints, item.dueDate, JSON.stringify(item.labels), initialCompletedAt, now, now],
          )
          created.push(formatCard(card))
        }
      })
    }
    if (created.length > 0)
      publishWorkspaceEvent({ type: 'board.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, imported: created.length, skipped: titled.length - created.length, cards: created }, 201)
  },
})
