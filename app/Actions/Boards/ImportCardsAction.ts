import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedBoard, jsonResponse, readJsonBody, resolveCompletedAt } from '../../Support/access'
import { allocateCardKeys, first, invalid, rows, validDate } from '../../Support/cards'
import { parseCsvRows } from '../../Support/csv'
import { publishWorkspaceEvent } from '../../Support/events'
import { MAX_TEXT_FIELD, sanitizeLabelList } from '../../Support/input'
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

      for (const r of parsed.slice(1, 251)) {
        const obj: Record<string, string> = {}
        header.forEach((h, idx) => { obj[h] = (r[idx] ?? '').trim() })
        incoming.push({
          title: obj.title || obj.summary || obj.name || '',
          description: obj.description || obj.body || '',
          status: obj.status || obj.state || obj.column || '',
          priority: obj.priority || 'medium',
          card_type: obj.type || obj.card_type || 'task',
          due_date: obj['due date'] || obj.due_date || '',
          labels: (obj.labels || '').split(/[;,]/).map(s => s.trim()).filter(Boolean),
          story_points: obj.estimate || obj.points || obj.story_points || '',
        })
      }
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

    const prepared = incoming
      .slice(0, 250)
      .map(item => ({ item, title: String(item.title || '').trim().slice(0, 255) }))
      .filter(entry => Boolean(entry.title))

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
          const { item, title } = prepared[i]!
          const statusLower = String(item.status || '').trim().toLowerCase()
          const colId = colLookup.get(statusLower) ?? Number(cols[0].id)
          const prioLower = String(item.priority || 'medium').toLowerCase()
          const priority = prioLower.includes('urg') ? 'urgent' : prioLower.includes('hi') ? 'high' : prioLower.includes('lo') ? 'low' : 'medium'
          const cardType = ['task', 'bug', 'feature', 'epic', 'issue'].includes(String(item.card_type)) ? String(item.card_type) : 'task'
          const labels = sanitizeLabelList(item.labels)
          const pts = item.story_points !== '' && item.story_points != null && Number.isFinite(Number(item.story_points)) ? Math.max(0, Number(item.story_points)) : null
          const dueDate = typeof item.due_date === 'string' && validDate(item.due_date.slice(0, 10)) ? item.due_date.slice(0, 10) : null
          const cardKey = keys[i]!
          const destCol = colById.get(colId)
          const initialCompletedAt = resolveCompletedAt(destCol, null, now)
          const pos = nextPosByCol.get(colId) ?? 0
          nextPosByCol.set(colId, pos + 1)
          const card = await first(
            `INSERT INTO cards (board_id, column_id, card_key, title, description, priority, card_type, position, story_points, due_date, labels_json, completed_at, is_archived, github_is_pr, github_sync_status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'local', ?, ?) RETURNING *`,
            [board.id, colId, cardKey, title, String(item.description || '').slice(0, MAX_TEXT_FIELD), priority, cardType, pos, pts, dueDate, JSON.stringify(labels), initialCompletedAt, now, now],
          )
          created.push(formatCard(card))
        }
      })
    }
    if (created.length > 0)
      publishWorkspaceEvent({ type: 'board.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, imported: created.length, cards: created }, 201)
  },
})
