import type { BoardSummary, CardIdentity, Deployment } from '../../resources/shared/contracts'
import { db } from '@stacksjs/database'
import { jsonResponse } from './access'
import { checkInput } from './action-input'

export function validDate(value: unknown): boolean {
  if (value == null || value === '')
    return true
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function validCount(value: unknown): boolean {
  return value == null || value === '' || ((typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)))
    && Number.isSafeInteger(Number(value)) && Number(value) >= 0)
}

export function invalid(field: string, message: string): Response {
  return jsonResponse({ error: message, errors: { [field]: [message] } }, 422)
}

export async function rows<T = any>(sql: string, parameters: unknown[] = []): Promise<T[]> {
  return await db.unsafe(sql, parameters) as unknown as T[]
}

export async function first<T = any>(sql: string, parameters: unknown[] = []): Promise<T | undefined> {
  return (await rows<T>(sql, parameters))[0]
}

export async function validateCardFields(boardId: number, body: Record<string, any>, currentSprint?: number | null): Promise<Response | null> {
  if (body.card_type !== undefined) {
    const typeCheck = await checkInput<{ card_type: string }>({ card_type: body.card_type }, { card_type: 'CardType' })
    if (!typeCheck.ok)
      return invalid('card_type', typeCheck.message)
  }
  if (body.due_date != null && body.due_date !== '') {
    const dateCheck = await checkInput<{ due_date: string }>({ due_date: body.due_date }, { due_date: 'IsoDate' })
    if (!dateCheck.ok)
      return invalid('due_date', dateCheck.message)
    body.due_date = dateCheck.value.due_date
  }
  if (!validCount(body.story_points))
    return invalid('story_points', 'Enter a nonnegative whole number of points.')
  if (body.position !== undefined && !validCount(body.position))
    return invalid('position', 'Enter a valid position.')
  if (body.column_id !== undefined && (!validCount(body.column_id) || !await first('SELECT id FROM board_columns WHERE board_id = ? AND id = ?', [boardId, Number(body.column_id)])))
    return invalid('column_id', 'Choose a column on this board.')
  if (body.sprint_id != null && body.sprint_id !== '') {
    if (!validCount(body.sprint_id))
      return invalid('sprint_id', 'Choose a sprint on this board.')
    const sprint = await first('SELECT status FROM sprints WHERE board_id = ? AND id = ?', [boardId, Number(body.sprint_id)])
    if (!sprint || (sprint.status === 'completed' && Number(body.sprint_id) !== currentSprint))
      return invalid('sprint_id', 'Choose an active or planned sprint on this board.')
  }
  if (body.assignee_user_id != null) {
    if (!validCount(body.assignee_user_id))
      return invalid('assignee_user_id', 'Invalid member.')
    const member = await first(`SELECT u.id, u.name FROM users u JOIN boards b ON b.id = ?
      JOIN workspaces w ON w.id = b.workspace_id WHERE u.id = ? AND (
        (w.team_id IS NULL AND w.owner_id = u.id) OR EXISTS (
          SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id
          WHERE t.id = w.team_id AND tm.user_id = u.id AND tm.status = 'active' AND t.status = 'active'
        ))`, [boardId, Number(body.assignee_user_id)])
    if (!member)
      return invalid('assignee_user_id', 'Choose a current workspace member.')
    body.assignee_name = member.name
  }
  if (body.labels !== undefined) {
    if (!Array.isArray(body.labels))
      return invalid('labels', 'Supply a list of labels.')
    const names = new Set<string>()
    const labels: { name: string, color: string }[] = []
    for (const label of body.labels) {
      const name = typeof label?.name === 'string' ? label.name.trim() : ''
      if (!name || name.length > 80 || typeof label?.color !== 'string')
        return invalid('labels', 'Each label needs a name and a six-digit hex color.')
      const colorCheck = await checkInput<{ color: string }>({ color: label.color }, { color: 'HexColor:6' })
      if (!colorCheck.ok)
        return invalid('labels', 'Each label needs a name and a six-digit hex color.')
      if (!names.has(name.toLowerCase()))
        labels.push({ name, color: colorCheck.value.color })
      names.add(name.toLowerCase())
    }
    body.labels = labels
  }
  return null
}

export async function cardStats(cardId: number) {
  return first<{ total: number, done: number, comments: number }>(`SELECT COUNT(*) AS total, COALESCE(SUM(is_completed),0) AS done,
    (SELECT COUNT(*) FROM card_comments WHERE card_id = ?) AS comments FROM card_checklists WHERE card_id = ?`, [cardId, cardId])
}

export function deployments(cardId: number) {
  return rows<Deployment>(`SELECT e.environment, e.status, e.preview_url, e.synced_at, e.commit_sha
    FROM deployment_card_events e JOIN deployment_cards dc ON dc.event_id = e.id
    WHERE dc.card_id = ? ORDER BY e.id DESC LIMIT 25`, [cardId])
}

export async function allocateCardKey(board: BoardSummary): Promise<string> {
  const next = await first(`UPDATE boards SET next_card_number = COALESCE(next_card_number, 1) + 1,
    updated_at = ? WHERE id = ? RETURNING next_card_number - 1 AS number`, [new Date().toISOString(), board.id])
  if (!next)
    throw new Error('Board no longer exists')
  return board.key_prefix + '-' + next.number
}

export async function allocateCardKeys(board: BoardSummary, count: number): Promise<string[]> {
  if (count <= 0)
    return []
  const next = await first<{ start: number }>(`UPDATE boards SET next_card_number = COALESCE(next_card_number, 1) + ?,
    updated_at = ? WHERE id = ? RETURNING next_card_number - ? AS start`, [count, new Date().toISOString(), board.id, count])
  if (!next)
    throw new Error('Board no longer exists')
  const keys: string[] = []
  const start = Number(next.start)
  for (let i = 0; i < count; i++)
    keys.push(`${board.key_prefix}-${start + i}`)
  return keys
}

// Call inside the same transaction as the card write. Only changed rows are updated via PK lookup.
export async function placeCard(card: CardIdentity & { position?: number }, target: number, requested: number): Promise<void> {
  const source = card.column_id
  const existing = await rows<{ id: number, position: number }>(`SELECT id, position FROM cards WHERE board_id = ? AND column_id = ?
    AND is_archived = 0 AND id != ? ORDER BY position, id DESC`, [card.board_id, target, card.id])
  const list = existing.map(r => ({ id: Number(r.id), position: Number(r.position) }))
  const insertAt = Math.max(0, Math.min(requested, list.length))
  const curPos = typeof card.position === 'number' ? card.position : -1
  list.splice(insertAt, 0, { id: Number(card.id), position: source === target ? curPos : -1 })

  const changed: Array<[number, number]> = []
  for (let i = 0; i < list.length; i++) {
    const item = list[i]!
    if (item.position !== i || (item.id === Number(card.id) && source !== target))
      changed.push([item.id, i])
  }

  if (changed.length === 1) {
    const [id, pos] = changed[0]!
    await db.unsafe('UPDATE cards SET position = ?, column_id = ? WHERE id = ?', [pos, target, id])
  }
  else if (changed.length > 1) {
    // Avoid `AND cards.board_id = ?` so SQLite drives from `json_each` into `cards` PRIMARY KEY
    // instead of scanning all cards on the board × json_each (quadratic).
    await db.unsafe(`UPDATE cards SET position = CAST(json_extract(p.value, '$[1]') AS INTEGER), column_id = ?
      FROM json_each(?) p WHERE cards.id = CAST(json_extract(p.value, '$[0]') AS INTEGER)`,
    [target, JSON.stringify(changed)])
  }

  if (source !== target)
    await compactLane(source, card.board_id)
}

export async function compactLane(columnId: number, boardId?: number) {
  let resolvedBoardId = boardId
  if (resolvedBoardId == null) {
    const col = await first<{ board_id: number }>('SELECT board_id FROM board_columns WHERE id = ?', [columnId])
    if (!col)
      return
    resolvedBoardId = Number(col.board_id)
  }
  await db.unsafe(`WITH ranked AS MATERIALIZED (
    SELECT id, ROW_NUMBER() OVER (ORDER BY position, id DESC) - 1 AS pos
    FROM cards WHERE board_id = ? AND column_id = ? AND is_archived = 0
  ) UPDATE cards SET position = ranked.pos FROM ranked WHERE cards.id = ranked.id AND cards.position != ranked.pos`, [resolvedBoardId, columnId])
}
