import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedBoard, inferStateCategory, jsonResponse, readJsonBody, slugify } from '../../Support/access'
import { first, invalid, validCount } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'CreateColumnAction',
  description: 'POST /boards/:boardId/columns',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const board = await findOwnedBoard(user, Number(request.params?.boardId))
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)

    const body = await readJsonBody(request)
    const name = String(body.name || '').trim().slice(0, 80)
    if (!name)
      return jsonResponse({ error: 'Column name is required' }, 400)

    const posRow = ((await db.unsafe('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM board_columns WHERE board_id = ?', [board.id])) as unknown as Array<{ pos: number }>)[0]
    const color = typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color : '#64748b'
    if (!validCount(body.wip_limit))
      return invalid('wip_limit', 'Use a nonnegative whole number for the WIP limit.')

    const wipLimit = body.wip_limit !== undefined && body.wip_limit !== null && body.wip_limit !== '' ? Math.max(0, Number(body.wip_limit)) : null
    const ghState = body.github_state_mapping === 'closed' || body.github_state_mapping === 'none' ? body.github_state_mapping : 'open'
    const ghLabel = body.github_label_mapping ? String(body.github_label_mapping).trim().slice(0, 80) : null
    const stateCategory = inferStateCategory(name, ghState, typeof body.state_category === 'string' ? body.state_category : null)
    const now = new Date().toISOString()

    const column = await first(
      `INSERT INTO board_columns (board_id, name, slug, color, position, wip_limit, state_category, github_state_mapping, github_label_mapping, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      [board.id, name, slugify(name), color, Number(posRow?.pos ?? 0), wipLimit, stateCategory, ghState, ghLabel, now, now],
    )
    publishWorkspaceEvent({ type: 'column.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ column }, 201)
  },
})
