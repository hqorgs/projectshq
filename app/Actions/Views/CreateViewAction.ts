import { Action } from '@stacksjs/actions/runtime'
import { currentUser, ensureUserWorkspace, jsonResponse, readJsonBody } from '../../Support/access'
import { first, invalid } from '../../Support/cards'
import { MAX_JSON_FIELD } from '../../Support/input'

export default new Action({
  name: 'CreateViewAction',
  description: 'POST /views',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const body = await readJsonBody(request)
    const name = String(body.name || '').trim().slice(0, 120)
    if (!name)
      return invalid('name', 'View name is required.')

    let boardId: number | null = null

    if (body.board_id != null && body.board_id !== '') {
      const bid = Number(body.board_id)
      if (!Number.isSafeInteger(bid) || bid <= 0)
        return invalid('board_id', 'Select a valid board in this workspace.')

      const ownedBoard = await first('SELECT id FROM boards WHERE id = ? AND workspace_id = ? AND is_archived = 0 LIMIT 1', [bid, workspace.id])
      if (!ownedBoard)
        return invalid('board_id', 'Board not found in this workspace.')

      boardId = bid
    }

    const isShared = body.is_shared ? 1 : 0
    const icon = typeof body.icon === 'string' ? body.icon.trim().slice(0, 40) || null : null
    const filtersJson = JSON.stringify(body.filters && typeof body.filters === 'object' ? body.filters : {})
    const displayJson = JSON.stringify(body.display && typeof body.display === 'object' ? body.display : {})
    if (filtersJson.length > MAX_JSON_FIELD || displayJson.length > MAX_JSON_FIELD)
      return invalid('filters', 'Saved view payload is too large.')

    const now = new Date().toISOString()
    const view = await first(
      `INSERT INTO saved_views (workspace_id, board_id, owner_user_id, is_shared, name, icon, filters_json, display_json, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM saved_views WHERE workspace_id = ?), ?, ?) RETURNING *`,
      [workspace.id, boardId, user.id, isShared, name, icon, filtersJson, displayJson, workspace.id, now, now],
    )
    return jsonResponse({
      view: {
        ...view,
        is_shared: Boolean(view.is_shared),
        filters: JSON.parse(filtersJson),
        display: JSON.parse(displayJson),
      },
    }, 201)
  },
})
