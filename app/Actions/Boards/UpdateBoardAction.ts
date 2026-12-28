import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { canManageWorkspace, currentUser, findOwnedBoard, jsonResponse, readJsonBody } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { invalid } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'UpdateBoardAction',
  description: 'PATCH /boards/:boardId',
  method: 'PATCH',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const boardId = Number(request.params?.boardId)
    const board = await findOwnedBoard(user, boardId)
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)

    const body = await readJsonBody(request)
    if (body.github_repo_full_name !== undefined && !await canManageWorkspace(user.id, board.workspace_id, user.selectedTeamId))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : board.name
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : board.description
    let color = board.color
    if (body.color !== undefined && body.color !== null && body.color !== '') {
      const colorCheck = await checkInput<{ color: string }>({ color: body.color }, { color: 'HexColor:6' })
      if (!colorCheck.ok)
        return invalid('color', 'Use a six-digit hex color (e.g. #2563eb).')
      color = colorCheck.value.color
    }
    const icon = typeof body.icon === 'string' && body.icon.trim().startsWith('i-') ? body.icon.trim().slice(0, 80) : board.icon
    const defaultView = ['board', 'list', 'sprints', 'roadmap'].includes(String(body.default_view)) ? String(body.default_view) : (board.default_view || 'board')

    const githubRepo = body.github_repo_full_name !== undefined
      ? (body.github_repo_full_name ? String(body.github_repo_full_name).trim().slice(0, 255) : null)
      : board.github_repo_full_name
    const now = new Date().toISOString()

    const expectedUpdatedAt = body.expected_updated_at
    if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== board.updated_at)
      return jsonResponse({ error: 'This board has changed. Reload it before saving.', updated_at: board.updated_at }, 409)

    const updatedRows = expectedUpdatedAt !== undefined
      ? ((await db.unsafe(
          'UPDATE boards SET name = ?, description = ?, color = ?, icon = ?, default_view = ?, github_repo_full_name = ?, updated_at = ? WHERE id = ? AND updated_at IS ? RETURNING *',
          [name, description, color, icon, defaultView, githubRepo, now, board.id, expectedUpdatedAt],
        )) as unknown as any[])
      : ((await db.unsafe(
          'UPDATE boards SET name = ?, description = ?, color = ?, icon = ?, default_view = ?, github_repo_full_name = ?, updated_at = ? WHERE id = ? RETURNING *',
          [name, description, color, icon, defaultView, githubRepo, now, board.id],
        )) as unknown as any[])
    const updated = updatedRows[0]
    if (!updated) {
      const latest = ((await db.unsafe('SELECT updated_at FROM boards WHERE id = ? LIMIT 1', [board.id])) as unknown as Array<{ updated_at: string | null }>)[0]
      return jsonResponse({ error: 'This board has changed. Reload it before saving.', updated_at: latest?.updated_at ?? null }, 409)
    }
    publishWorkspaceEvent({ type: 'board.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ board: updated })
  },
})
