import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { availableKeyPrefix, canManageWorkspace, createDefaultColumns, currentUser, deriveKeyPrefix, ensureUserWorkspace, jsonResponse, readJsonBody, recordActivity, slugify } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { invalid } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'CreateBoardAction',
  description: 'POST /boards',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const body = await readJsonBody(request)
    const name = String(body.name || '').trim().slice(0, 120)
    if (!name)
      return jsonResponse({ error: 'Board name is required' }, 400)

    let color = '#2563eb'
    if (body.color !== undefined && body.color !== null && body.color !== '') {
      const colorCheck = await checkInput<{ color: string }>({ color: body.color }, { color: 'HexColor:6' })
      if (!colorCheck.ok)
        return invalid('color', 'Use a six-digit hex color (e.g. #2563eb).')
      color = colorCheck.value.color
    }

    const txResult = await db.transaction(async () => {
      if (body.github_repo_full_name && !await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
        return { response: jsonResponse({ error: 'Workspace administrator access required.' }, 403), boardId: null as number | null }

      const baseSlug = slugify(name).replace(/^member-(\d+)$/, 'board-member-$1')
      let slug = baseSlug
      let attempt = 2

      while (((await db.unsafe('SELECT id FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1', [workspace.id, slug])) as unknown as any[]).length > 0) {
        slug = `${baseSlug}-${attempt++}`
      }

      const chosenPrefix = String(body.key_prefix || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
      const keyPrefix = chosenPrefix || await availableKeyPrefix(workspace.id, deriveKeyPrefix(name))
      const icon = typeof body.icon === 'string' && body.icon.startsWith('i-') ? body.icon.slice(0, 80) : 'i-hugeicons-kanban'
      const githubRepo = typeof body.github_repo_full_name === 'string' && body.github_repo_full_name.trim()
        ? body.github_repo_full_name.trim().slice(0, 255)
        : null
      const now = new Date().toISOString()
      const posRow = ((await db.unsafe('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM boards WHERE workspace_id = ?', [workspace.id])) as unknown as Array<{ pos: number }>)[0]

      await db.unsafe(
        `INSERT INTO boards (workspace_id, name, slug, key_prefix, description, icon, color, default_view, github_repo_full_name, next_card_number, is_archived, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'board', ?, 1, 0, ?, ?, ?)`,
        [workspace.id, name, slug, keyPrefix, body.description ? String(body.description).slice(0, 500) : null, icon, color, githubRepo, Number(posRow?.pos ?? 0), now, now],
      )

      const board = ((await db.unsafe('SELECT * FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1', [workspace.id, slug])) as unknown as any[])[0]
      const columns = await createDefaultColumns(board.id)

      await recordActivity({
        workspaceId: workspace.id,
        boardId: board.id,
        actorUserId: user.id,
        actorName: user.name,
        action: 'board.created',
        summary: `Created board ${name} (${keyPrefix}).`,
      })

      return { response: jsonResponse({ board, columns }, 201), boardId: Number(board.id) }
    })

    if (txResult.boardId)
      publishWorkspaceEvent({ type: 'board.updated', workspaceId: workspace.id, boardId: txResult.boardId, actorUserId: user.id, actorName: user.name })
    return txResult.response
  },
})
