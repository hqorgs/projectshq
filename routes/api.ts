import process from 'node:process'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { verifyGitHubWebhookSignature } from '../app/Services/GitHub/client'
import {
  connectGitHubAccount,
  discoverRepositories,
  getWorkspaceConnection,
  processGitHubWebhook,
  pushCardToGitHub,
  pushCommentToGitHub,
  syncAllEnabledRepos,
  syncSingleRepo,
} from '../app/Services/GitHub/sync'
import {
  createDefaultColumns,
  currentUser,
  deriveKeyPrefix,
  ensureTeamMemberBoard,
  ensureUserWorkspace,
  findOwnedBoard,
  findOwnedCard,
  findOwnedChecklistItem,
  findOwnedColumn,
  findOwnedSprint,
  jsonResponse,
  memberBoardSlug,
  readJsonBody,
  recordActivity,
  resolveUserTeamContext,
  slugify,
} from '../app/Support/access'
import { decryptSecret, maskSecret } from '../app/Support/crypto'

function safeJsonArray(value: unknown): any[] {
  if (Array.isArray(value))
    return value
  if (typeof value !== 'string')
    return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  }
  catch {
    return []
  }
}

function formatCard(
  row: any,
  checklistStats?: { total: number, done: number },
  commentCount = 0,
  options: { compact?: boolean } = {},
) {
  const labels = safeJsonArray(row.labels_json)
  if (options.compact) {
    const rest = { ...row }
    delete rest.labels_json
    return {
      ...rest,
      description: typeof rest.description === 'string' && rest.description.length > 240
        ? rest.description.slice(0, 240)
        : (rest.description ?? ''),
      labels,
      is_archived: Boolean(row.is_archived),
      github_is_pr: Boolean(row.github_is_pr),
      checklist_total: checklistStats?.total ?? 0,
      checklist_done: checklistStats?.done ?? 0,
      comment_count: commentCount,
    }
  }
  return {
    ...row,
    labels,
    is_archived: Boolean(row.is_archived),
    github_is_pr: Boolean(row.github_is_pr),
    checklist_total: checklistStats?.total ?? 0,
    checklist_done: checklistStats?.done ?? 0,
    comment_count: commentCount,
  }
}

function requestHasCompactFlag(request: any): boolean {
  try {
    const rawUrl = String(request?.url || '')
    if (!rawUrl.includes('compact='))
      return false
    const parsed = new URL(rawUrl, 'http://localhost')
    const val = parsed.searchParams.get('compact')
    return val === '1' || val === 'true'
  }
  catch {
    return false
  }
}

async function hydrateBoardData(boardId: number, options: { compact?: boolean } = {}) {
  const [columns, rawCards, sprints, checkRows, commentRows] = await Promise.all([
    db.unsafe(
      'SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC',
      [boardId],
    ) as unknown as Promise<any[]>,
    db.unsafe(
      'SELECT * FROM cards WHERE board_id = ? AND is_archived = 0 ORDER BY position ASC, id DESC',
      [boardId],
    ) as unknown as Promise<any[]>,
    db.unsafe(
      'SELECT * FROM sprints WHERE board_id = ? ORDER BY CASE status WHEN \'active\' THEN 0 WHEN \'planned\' THEN 1 ELSE 2 END, id DESC',
      [boardId],
    ) as unknown as Promise<any[]>,
    db.unsafe(
      `SELECT cc.card_id, COUNT(*) AS total, SUM(CASE WHEN cc.is_completed = 1 THEN 1 ELSE 0 END) AS done
         FROM card_checklists cc
         JOIN cards c ON c.id = cc.card_id
        WHERE c.board_id = ? AND c.is_archived = 0
        GROUP BY cc.card_id`,
      [boardId],
    ) as unknown as Promise<Array<{ card_id: number, total: number, done: number }>>,
    db.unsafe(
      `SELECT cm.card_id, COUNT(*) AS n
         FROM card_comments cm
         JOIN cards c ON c.id = cm.card_id
        WHERE c.board_id = ? AND c.is_archived = 0
        GROUP BY cm.card_id`,
      [boardId],
    ) as unknown as Promise<Array<{ card_id: number, n: number }>>,
  ])

  const checklistMap = new Map<number, { total: number, done: number }>()
  for (const r of (checkRows ?? []))
    checklistMap.set(Number(r.card_id), { total: Number(r.total || 0), done: Number(r.done || 0) })

  const commentMap = new Map<number, number>()
  for (const r of (commentRows ?? []))
    commentMap.set(Number(r.card_id), Number(r.n || 0))

  const cards = (rawCards ?? []).map(c => formatCard(c, checklistMap.get(Number(c.id)), commentMap.get(Number(c.id)) ?? 0, options))
  return { columns: columns ?? [], cards, sprints: sprints ?? [] }
}

// Health check
route.get('/health', async () => {
  try {
    await db.unsafe('SELECT 1 AS ok')
    return jsonResponse({ ok: true, service: 'projectshq', database: 'sqlite', timestamp: new Date().toISOString() })
  }
  catch (err) {
    return jsonResponse({ ok: false, error: err instanceof Error ? err.message : 'db_error' }, 500)
  }
})

// Authenticated workspace overview & bootstrap
route.get('/workspace', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)

  const [workspace, teamContext] = await Promise.all([
    ensureUserWorkspace(user, request),
    resolveUserTeamContext(user.id, request),
  ])

  const [boards, activities, conn, statsRows, priorityRows] = await Promise.all([
    db.unsafe(
      `SELECT b.*,
              (SELECT COUNT(*) FROM cards c WHERE c.board_id = b.id AND c.is_archived = 0) AS card_count,
              (SELECT COUNT(*) FROM cards c
                 JOIN board_columns col ON col.id = c.column_id
                WHERE c.board_id = b.id AND c.is_archived = 0 AND col.github_state_mapping != 'closed') AS open_count
         FROM boards b
        WHERE b.workspace_id = ? AND b.is_archived = 0
        ORDER BY b.position ASC, b.id ASC`,
      [workspace.id],
    ) as unknown as Promise<any[]>,
    db.unsafe(
      'SELECT * FROM activity_logs WHERE workspace_id = ? ORDER BY id DESC LIMIT 25',
      [workspace.id],
    ) as unknown as Promise<any[]>,
    getWorkspaceConnection(workspace.id),
    db.unsafe(
      `SELECT
         COUNT(*) AS total_cards,
         SUM(CASE WHEN col.github_state_mapping = 'closed' THEN 1 ELSE 0 END) AS done_cards,
         SUM(CASE WHEN col.slug = 'in-progress' THEN 1 ELSE 0 END) AS in_progress_cards,
         SUM(CASE WHEN c.priority = 'urgent' AND col.github_state_mapping != 'closed' THEN 1 ELSE 0 END) AS urgent_open,
         SUM(CASE WHEN c.github_issue_number IS NOT NULL THEN 1 ELSE 0 END) AS github_synced_cards
       FROM cards c
       JOIN boards b ON b.id = c.board_id
       JOIN board_columns col ON col.id = c.column_id
      WHERE b.workspace_id = ? AND c.is_archived = 0`,
      [workspace.id],
    ) as unknown as Promise<any[]>,
    db.unsafe(
      `SELECT c.priority, COUNT(*) AS count
         FROM cards c
         JOIN boards b ON b.id = c.board_id
         JOIN board_columns col ON col.id = c.column_id
        WHERE b.workspace_id = ? AND c.is_archived = 0 AND col.github_state_mapping != 'closed'
        GROUP BY c.priority`,
      [workspace.id],
    ) as unknown as Promise<Array<{ priority: string, count: number }>>,
  ])

  const repos = conn
    ? (((await db.unsafe(
        'SELECT * FROM github_repos WHERE connection_id = ? ORDER BY sync_enabled DESC, open_issues_count DESC, full_name ASC',
        [conn.id],
      )) as unknown as any[]) ?? [])
    : []

  const statsRow = (statsRows ?? [])[0] ?? {}

  return jsonResponse({
    user: {
      ...user,
      avatar: user.avatar || conn?.account_avatar || null,
    },
    workspace,
    team: teamContext.activeTeam,
    teams: teamContext.teams,
    boards,
    activities,
    stats: {
      totalCards: Number(statsRow.total_cards || 0),
      doneCards: Number(statsRow.done_cards || 0),
      openCards: Math.max(0, Number(statsRow.total_cards || 0) - Number(statsRow.done_cards || 0)),
      inProgressCards: Number(statsRow.in_progress_cards || 0),
      urgentOpen: Number(statsRow.urgent_open || 0),
      githubSyncedCards: Number(statsRow.github_synced_cards || 0),
      syncedReposCount: repos.filter(r => Boolean(r.sync_enabled)).length,
      totalReposCount: repos.length,
    },
    priorityBreakdown: priorityRows,
    github: conn
      ? {
          connected: true,
          id: conn.id,
          account_login: conn.account_login,
          account_avatar: conn.account_avatar,
          token_preview: maskSecret(decryptSecret(conn.access_token)),
          token_scopes: conn.token_scopes,
          watched_orgs: safeJsonArray(conn.watched_orgs_json),
          auto_sync_enabled: Boolean(conn.auto_sync_enabled),
          auto_push_enabled: Boolean(conn.auto_push_enabled),
          sync_prs: Boolean(conn.sync_prs),
          last_synced_at: conn.last_synced_at,
          last_sync_status: conn.last_sync_status,
          last_sync_summary: conn.last_sync_summary,
          has_env_token: Boolean(process.env.GITHUB_TOKEN),
          repos,
        }
      : {
          connected: false,
          has_env_token: Boolean(process.env.GITHUB_TOKEN),
          repos: [],
        },
  })
})

route.patch('/workspace', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const body = await readJsonBody(request)
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : workspace.name
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : workspace.description
  const accent = typeof body.accent_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.accent_color.trim())
    ? body.accent_color.trim()
    : workspace.accent_color
  const now = new Date().toISOString()

  await db.unsafe(
    'UPDATE workspaces SET name = ?, description = ?, accent_color = ?, updated_at = ? WHERE id = ?',
    [name, description, accent, now, workspace.id],
  )
  const updated = ((await db.unsafe('SELECT * FROM workspaces WHERE id = ? LIMIT 1', [workspace.id])) as unknown as any[])[0]
  return jsonResponse({ workspace: updated })
})

// Team boards — every team member gets their own board + unified assigned work overview
route.get('/team/boards', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const [workspace, teamContext] = await Promise.all([
    ensureUserWorkspace(user, request),
    resolveUserTeamContext(user.id, request),
  ])

  const ensureAll = String(request?.url || '').includes('ensure=1')
  const roster = teamContext.activeTeam?.members?.length
    ? teamContext.activeTeam.members
    : [{ id: user.id, user_id: user.id, name: user.name, email: user.email, role: 'owner', status: 'active' }]

  if (ensureAll) {
    for (let i = 0; i < roster.length; i++) {
      const m = roster[i]!
      await ensureTeamMemberBoard(workspace.id, { user_id: m.user_id, name: m.name, email: m.email }, i)
    }
  }

  const [boards, cards] = await Promise.all([
    db.unsafe(
      `SELECT b.*,
              (SELECT COUNT(*) FROM cards c WHERE c.board_id = b.id AND c.is_archived = 0) AS card_count,
              (SELECT COUNT(*) FROM cards c
                 JOIN board_columns col ON col.id = c.column_id
                WHERE c.board_id = b.id AND c.is_archived = 0 AND col.slug != 'done') AS open_count
         FROM boards b
        WHERE b.workspace_id = ? AND b.is_archived = 0
        ORDER BY b.position ASC, b.id ASC`,
      [workspace.id],
    ) as unknown as Promise<any[]>,
    db.unsafe(
      `SELECT c.*, col.slug AS column_slug, col.name AS column_name, b.name AS board_name
         FROM cards c
         JOIN boards b ON b.id = c.board_id
         JOIN board_columns col ON col.id = c.column_id
        WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0
        ORDER BY c.updated_at DESC, c.id DESC
        LIMIT 500`,
      [workspace.id],
    ) as unknown as Promise<any[]>,
  ])

  const members = roster.map((m) => {
    const slug = memberBoardSlug(m.user_id)
    const lowerName = String(m.name || '').trim().toLowerCase()
    const lowerPossessive = `${lowerName}'s board`
    const personalBoard = boards.find(b =>
      String(b.slug || '') === slug
      || String(b.name || '').trim().toLowerCase() === lowerPossessive
      || String(b.name || '').trim().toLowerCase() === lowerName,
    ) ?? null

    const memberCards = cards.filter((c) => {
      if (personalBoard && Number(c.board_id) === Number(personalBoard.id))
        return true
      const assignee = String(c.assignee_name || '').trim().toLowerCase()
      return Boolean(assignee && (assignee === lowerName || assignee === String(m.email || '').trim().toLowerCase()))
    })
    const openCards = memberCards.filter(c => String(c.column_slug || '') !== 'done')
    const inProgress = openCards.filter(c => String(c.column_slug || '') === 'in-progress')
    const urgent = openCards.filter(c => String(c.priority || '').toLowerCase() === 'urgent')
    const done = memberCards.length - openCards.length

    return {
      user_id: m.user_id,
      name: m.name,
      email: m.email,
      avatar: m.avatar ?? null,
      role: m.role,
      board: personalBoard,
      open_count: openCards.length,
      in_progress_count: inProgress.length,
      urgent_count: urgent.length,
      done_count: done,
      cards: openCards.slice(0, 40),
    }
  })

  return jsonResponse({
    team: teamContext.activeTeam,
    members,
  })
})

route.post('/team/members/:userId/board', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const targetUserId = Number(request.params?.userId)
  if (!Number.isFinite(targetUserId) || targetUserId <= 0)
    return jsonResponse({ error: 'Invalid team member id' }, 400)

  const [workspace, teamContext] = await Promise.all([
    ensureUserWorkspace(user, request),
    resolveUserTeamContext(user.id, request),
  ])
  const roster = teamContext.activeTeam?.members?.length
    ? teamContext.activeTeam.members
    : [{ id: user.id, user_id: user.id, name: user.name, email: user.email, role: 'owner', status: 'active' }]

  const memberIndex = roster.findIndex(m => Number(m.user_id) === targetUserId)
  const member = memberIndex >= 0 ? roster[memberIndex]! : null
  if (!member)
    return jsonResponse({ error: 'Team member not found' }, 404)

  const ensured = await ensureTeamMemberBoard(workspace.id, {
    user_id: member.user_id,
    name: member.name,
    email: member.email,
  }, memberIndex)

  if (ensured.created) {
    await recordActivity({
      workspaceId: workspace.id,
      boardId: ensured.board.id,
      actorName: user.name,
      action: 'board.created',
      summary: `Created personal team board for ${member.name}.`,
    })
  }

  return jsonResponse(ensured, ensured.created ? 201 : 200)
})

// Boards
route.post('/boards', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const body = await readJsonBody(request)
  const name = String(body.name || '').trim().slice(0, 120)
  if (!name)
    return jsonResponse({ error: 'Board name is required' }, 400)

  const baseSlug = slugify(name)
  let slug = baseSlug
  let attempt = 2
  while (((await db.unsafe('SELECT id FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1', [workspace.id, slug])) as unknown as any[]).length > 0) {
    slug = `${baseSlug}-${attempt++}`
  }

  const keyPrefix = String(body.key_prefix || deriveKeyPrefix(name)).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'PRJ'
  const color = typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color : '#2563eb'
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
    actorName: user.name,
    action: 'board.created',
    summary: `Created board ${name} (${keyPrefix}).`,
  })

  return jsonResponse({ board, columns }, 201)
})

route.get('/boards/:boardId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const boardId = Number(request.params?.boardId)
  const board = await findOwnedBoard(user.id, boardId)
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)

  const data = await hydrateBoardData(board.id, { compact: requestHasCompactFlag(request) })
  return jsonResponse({ board, ...data })
})

route.patch('/boards/:boardId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const boardId = Number(request.params?.boardId)
  const board = await findOwnedBoard(user.id, boardId)
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)

  const body = await readJsonBody(request)
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : board.name
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : board.description
  const color = typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color : board.color
  const githubRepo = body.github_repo_full_name !== undefined
    ? (body.github_repo_full_name ? String(body.github_repo_full_name).trim().slice(0, 255) : null)
    : board.github_repo_full_name
  const now = new Date().toISOString()

  await db.unsafe(
    'UPDATE boards SET name = ?, description = ?, color = ?, github_repo_full_name = ?, updated_at = ? WHERE id = ?',
    [name, description, color, githubRepo, now, board.id],
  )
  const updated = ((await db.unsafe('SELECT * FROM boards WHERE id = ? LIMIT 1', [board.id])) as unknown as any[])[0]
  return jsonResponse({ board: updated })
})

route.delete('/boards/:boardId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const boardId = Number(request.params?.boardId)
  const board = await findOwnedBoard(user.id, boardId)
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)

  await db.unsafe('UPDATE boards SET is_archived = 1, updated_at = ? WHERE id = ?', [new Date().toISOString(), board.id])
  return jsonResponse({ ok: true })
})

// Columns
route.post('/boards/:boardId/columns', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const board = await findOwnedBoard(user.id, Number(request.params?.boardId))
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)

  const body = await readJsonBody(request)
  const name = String(body.name || '').trim().slice(0, 80)
  if (!name)
    return jsonResponse({ error: 'Column name is required' }, 400)

  const posRow = ((await db.unsafe('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM board_columns WHERE board_id = ?', [board.id])) as unknown as Array<{ pos: number }>)[0]
  const color = typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color : '#64748b'
  const wipLimit = body.wip_limit !== undefined && body.wip_limit !== null && body.wip_limit !== '' ? Math.max(0, Number(body.wip_limit)) : null
  const ghState = body.github_state_mapping === 'closed' || body.github_state_mapping === 'none' ? body.github_state_mapping : 'open'
  const ghLabel = body.github_label_mapping ? String(body.github_label_mapping).trim().slice(0, 80) : null
  const now = new Date().toISOString()

  await db.unsafe(
    `INSERT INTO board_columns (board_id, name, slug, color, position, wip_limit, github_state_mapping, github_label_mapping, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [board.id, name, slugify(name), color, Number(posRow?.pos ?? 0), wipLimit, ghState, ghLabel, now, now],
  )
  const column = ((await db.unsafe('SELECT * FROM board_columns WHERE board_id = ? ORDER BY id DESC LIMIT 1', [board.id])) as unknown as any[])[0]
  return jsonResponse({ column }, 201)
})

route.patch('/columns/:columnId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const colId = Number(request.params?.columnId)
  const col = await findOwnedColumn(user.id, colId)
  if (!col)
    return jsonResponse({ error: 'Column not found' }, 404)

  const body = await readJsonBody(request)
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : col.name
  const color = typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color : col.color
  const wipLimit = body.wip_limit !== undefined ? (body.wip_limit === null || body.wip_limit === '' ? null : Math.max(0, Number(body.wip_limit))) : col.wip_limit
  const ghState = body.github_state_mapping === 'open' || body.github_state_mapping === 'closed' || body.github_state_mapping === 'none'
    ? body.github_state_mapping
    : col.github_state_mapping
  const ghLabel = body.github_label_mapping !== undefined ? (body.github_label_mapping ? String(body.github_label_mapping).trim().slice(0, 80) : null) : col.github_label_mapping

  await db.unsafe(
    'UPDATE board_columns SET name = ?, slug = ?, color = ?, wip_limit = ?, github_state_mapping = ?, github_label_mapping = ?, updated_at = ? WHERE id = ?',
    [name, slugify(name), color, wipLimit, ghState, ghLabel, new Date().toISOString(), col.id],
  )
  const updated = ((await db.unsafe('SELECT * FROM board_columns WHERE id = ? LIMIT 1', [col.id])) as unknown as any[])[0]
  return jsonResponse({ column: updated })
})

route.delete('/columns/:columnId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const colId = Number(request.params?.columnId)
  const col = await findOwnedColumn(user.id, colId)
  if (!col)
    return jsonResponse({ error: 'Column not found' }, 404)

  const siblings = ((await db.unsafe('SELECT id FROM board_columns WHERE board_id = ? AND id != ? ORDER BY position ASC', [col.board_id, col.id])) as unknown as Array<{ id: number }>) ?? []
  const fallbackSibling = siblings[0]
  if (!fallbackSibling)
    return jsonResponse({ error: 'A board must keep at least one column' }, 400)

  await db.unsafe('UPDATE cards SET column_id = ? WHERE column_id = ?', [fallbackSibling.id, col.id])
  await db.unsafe('DELETE FROM board_columns WHERE id = ?', [col.id])
  return jsonResponse({ ok: true })
})

// Cards
route.get('/boards/:boardId/cards', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const board = await findOwnedBoard(user.id, Number(request.params?.boardId))
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)
  const data = await hydrateBoardData(board.id)
  return jsonResponse({ cards: data.cards, columns: data.columns, sprints: data.sprints })
})

route.post('/boards/:boardId/cards', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const board = await findOwnedBoard(user.id, Number(request.params?.boardId))
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)

  const body = await readJsonBody(request)
  const title = String(body.title || '').trim().slice(0, 255)
  if (!title)
    return jsonResponse({ error: 'Card title is required' }, 400)

  const columns = ((await db.unsafe('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [board.id])) as unknown as any[]) ?? []
  if (columns.length === 0)
    return jsonResponse({ error: 'Board has no columns' }, 400)

  const columnId = Number(body.column_id) && columns.some(c => Number(c.id) === Number(body.column_id))
    ? Number(body.column_id)
    : Number(columns[0].id)

  const nextNum = Number(board.next_card_number || 1)
  const cardKey = `${board.key_prefix}-${nextNum}`
  const posRow = ((await db.unsafe('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE column_id = ?', [columnId])) as unknown as Array<{ pos: number }>)[0]
  const priority = ['urgent', 'high', 'medium', 'low'].includes(String(body.priority)) ? String(body.priority) : 'medium'
  const cardType = ['task', 'bug', 'feature', 'epic', 'issue'].includes(String(body.card_type)) ? String(body.card_type) : 'task'
  const labels = safeJsonArray(body.labels)
  const sprintId = body.sprint_id ? Number(body.sprint_id) : null
  const storyPoints = body.story_points !== undefined && body.story_points !== null && body.story_points !== '' ? Math.max(0, Number(body.story_points)) : null
  const dueDate = typeof body.due_date === 'string' && body.due_date.trim() ? body.due_date.trim().slice(0, 40) : null
  const assignee = typeof body.assignee_name === 'string' && body.assignee_name.trim() ? body.assignee_name.trim().slice(0, 120) : null
  const now = new Date().toISOString()

  await db.unsafe(
    `INSERT INTO cards (
       board_id, column_id, sprint_id, card_key, title, description, priority, card_type, position,
       story_points, due_date, assignee_name, labels_json, is_archived, github_is_pr,
       github_sync_status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'local', ?, ?)`,
    [
      board.id,
      columnId,
      sprintId,
      cardKey,
      title,
      typeof body.description === 'string' ? body.description : '',
      priority,
      cardType,
      Number(posRow?.pos ?? 0),
      storyPoints,
      dueDate,
      assignee,
      JSON.stringify(labels),
      now,
      now,
    ],
  )
  await db.unsafe('UPDATE boards SET next_card_number = ?, updated_at = ? WHERE id = ?', [nextNum + 1, now, board.id])

  let card = ((await db.unsafe('SELECT * FROM cards WHERE board_id = ? AND card_key = ? ORDER BY id DESC LIMIT 1', [board.id, cardKey])) as unknown as any[])[0]

  await recordActivity({
    workspaceId: board.workspace_id,
    boardId: board.id,
    cardId: card.id,
    actorName: user.name,
    action: 'card.created',
    summary: `Created ${cardKey}: ${title}`,
  })

  let githubError: string | null = null
  if (body.post_to_github) {
    try {
      const pushed = await pushCardToGitHub(card.id, {
        targetRepo: body.github_repo || board.github_repo_full_name || null,
        actorName: user.name,
      })
      card = pushed.card
    }
    catch (err) {
      githubError = err instanceof Error ? err.message : 'Could not post issue to GitHub'
    }
  }

  return jsonResponse({ card: formatCard(card), githubError }, 201)
})

route.get('/cards/:cardId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user.id, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)

  const checklists = ((await db.unsafe('SELECT * FROM card_checklists WHERE card_id = ? ORDER BY position ASC, id ASC', [card.id])) as unknown as any[]) ?? []
  const comments = ((await db.unsafe('SELECT * FROM card_comments WHERE card_id = ? ORDER BY id ASC', [card.id])) as unknown as any[]) ?? []
  const activities = ((await db.unsafe('SELECT * FROM activity_logs WHERE card_id = ? ORDER BY id DESC LIMIT 20', [card.id])) as unknown as any[]) ?? []

  return jsonResponse({
    card: formatCard(card, { total: checklists.length, done: checklists.filter(i => Boolean(i.is_completed)).length }, comments.length),
    checklists: checklists.map(i => ({ ...i, is_completed: Boolean(i.is_completed) })),
    comments: comments.map(c => ({ ...c, posted_to_github: Boolean(c.posted_to_github) })),
    activities,
  })
})

route.patch('/cards/:cardId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user.id, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)

  const body = await readJsonBody(request)
  const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 255) : card.title
  const description = body.description !== undefined ? String(body.description ?? '') : card.description
  const priority = ['urgent', 'high', 'medium', 'low'].includes(String(body.priority)) ? String(body.priority) : card.priority
  const cardType = ['task', 'bug', 'feature', 'epic', 'issue'].includes(String(body.card_type)) ? String(body.card_type) : card.card_type
  const columnId = body.column_id !== undefined ? Number(body.column_id) : Number(card.column_id)
  const sprintId = body.sprint_id !== undefined ? (body.sprint_id === null || body.sprint_id === '' ? null : Number(body.sprint_id)) : card.sprint_id
  const storyPoints = body.story_points !== undefined ? (body.story_points === null || body.story_points === '' ? null : Math.max(0, Number(body.story_points))) : card.story_points
  const dueDate = body.due_date !== undefined ? (body.due_date ? String(body.due_date).trim().slice(0, 40) : null) : card.due_date
  const assignee = body.assignee_name !== undefined ? (body.assignee_name ? String(body.assignee_name).trim().slice(0, 120) : null) : card.assignee_name
  const labelsJson = body.labels !== undefined ? JSON.stringify(safeJsonArray(body.labels)) : card.labels_json
  const now = new Date().toISOString()

  await db.unsafe(
    `UPDATE cards
        SET title = ?, description = ?, priority = ?, card_type = ?, column_id = ?, sprint_id = ?,
            story_points = ?, due_date = ?, assignee_name = ?, labels_json = ?, updated_at = ?
      WHERE id = ?`,
    [title, description, priority, cardType, columnId, sprintId, storyPoints, dueDate, assignee, labelsJson, now, card.id],
  )

  let updated = ((await db.unsafe('SELECT * FROM cards WHERE id = ? LIMIT 1', [card.id])) as unknown as any[])[0]
  let githubError: string | null = null

  if (updated.github_issue_number && body.skip_github_push !== true) {
    const conn = await getWorkspaceConnection(card.workspace_id)
    if (conn?.auto_push_enabled) {
      try {
        const pushed = await pushCardToGitHub(card.id, { actorName: user.name })
        updated = pushed.card
      }
      catch (err) {
        githubError = err instanceof Error ? err.message : 'GitHub sync failed'
      }
    }
  }

  return jsonResponse({ card: formatCard(updated), githubError })
})

route.post('/cards/:cardId/move', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user.id, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)

  const body = await readJsonBody(request)
  const targetColumnId = Number(body.column_id)
  const targetCol = ((await db.unsafe('SELECT * FROM board_columns WHERE id = ? AND board_id = ? LIMIT 1', [targetColumnId, card.board_id])) as unknown as any[])[0]
  if (!targetCol)
    return jsonResponse({ error: 'Target column not found on this board' }, 404)

  const targetPos = Number.isFinite(Number(body.position)) ? Math.max(0, Number(body.position)) : 0
  const now = new Date().toISOString()

  // Fast O(1) SQL shift instead of N sequential per-card UPDATE queries
  await db.unsafe(
    'UPDATE cards SET position = position + 1 WHERE column_id = ? AND id != ? AND is_archived = 0 AND position >= ?',
    [targetColumnId, card.id, targetPos],
  )
  await db.unsafe(
    'UPDATE cards SET column_id = ?, position = ?, updated_at = ? WHERE id = ?',
    [targetColumnId, targetPos, now, card.id],
  )

  if (Number(card.column_id) !== targetColumnId) {
    await recordActivity({
      workspaceId: card.workspace_id,
      boardId: card.board_id,
      cardId: card.id,
      actorName: user.name,
      action: 'card.moved',
      summary: `Moved ${card.card_key} to ${targetCol.name}.`,
    })
  }

  let updated = ((await db.unsafe('SELECT * FROM cards WHERE id = ? LIMIT 1', [card.id])) as unknown as any[])[0]
  let githubError: string | null = null

  if (updated.github_issue_number && Number(card.column_id) !== targetColumnId) {
    const conn = await getWorkspaceConnection(card.workspace_id)
    if (conn?.auto_push_enabled) {
      try {
        const pushed = await pushCardToGitHub(card.id, { actorName: user.name })
        updated = pushed.card
      }
      catch (err) {
        githubError = err instanceof Error ? err.message : 'GitHub status update failed'
      }
    }
  }

  return jsonResponse({ card: formatCard(updated), githubError })
})

route.post('/cards/:cardId/push-github', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user.id, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)

  const body = await readJsonBody(request)
  try {
    const result = await pushCardToGitHub(card.id, {
      targetRepo: body.github_repo ? String(body.github_repo).trim() : null,
      actorName: user.name,
    })
    return jsonResponse({ ok: true, action: result.action, card: formatCard(result.card) })
  }
  catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Failed to push card to GitHub' }, 400)
  }
})

route.post('/cards/bulk', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const body = await readJsonBody(request)
  const rawIds = Array.isArray(body.ids) ? body.ids : (Array.isArray(body.card_ids) ? body.card_ids : [])
  const ids = rawIds.map(Number).filter((n: number) => Number.isFinite(n) && n > 0).slice(0, 100)
  if (ids.length === 0)
    return jsonResponse({ error: 'No card IDs supplied' }, 400)

  const now = new Date().toISOString()
  let updated = 0
  for (const id of ids) {
    const card = await findOwnedCard(user.id, id)
    if (!card)
      continue
    if (body.archive === true) {
      await db.unsafe('UPDATE cards SET is_archived = 1, updated_at = ? WHERE id = ?', [now, id])
      updated++
      continue
    }
    const nextCol = body.column_id ? Number(body.column_id) : card.column_id
    const nextPriority = ['urgent', 'high', 'medium', 'low'].includes(String(body.priority)) ? String(body.priority) : card.priority
    const nextSprint = body.sprint_id !== undefined ? (body.sprint_id ? Number(body.sprint_id) : null) : card.sprint_id
    await db.unsafe('UPDATE cards SET column_id = ?, priority = ?, sprint_id = ?, updated_at = ? WHERE id = ?', [nextCol, nextPriority, nextSprint, now, id])
    updated++
  }

  return jsonResponse({ ok: true, updated })
})

route.delete('/cards/:cardId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user.id, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)

  await db.unsafe('DELETE FROM card_checklists WHERE card_id = ?', [card.id])
  await db.unsafe('DELETE FROM card_comments WHERE card_id = ?', [card.id])
  await db.unsafe('DELETE FROM cards WHERE id = ?', [card.id])
  return jsonResponse({ ok: true })
})

// Checklists
route.post('/cards/:cardId/checklists', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user.id, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)

  const body = await readJsonBody(request)
  const title = String(body.title || '').trim().slice(0, 255)
  if (!title)
    return jsonResponse({ error: 'Checklist title is required' }, 400)

  const posRow = ((await db.unsafe('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM card_checklists WHERE card_id = ?', [card.id])) as unknown as Array<{ pos: number }>)[0]
  const now = new Date().toISOString()
  await db.unsafe(
    'INSERT INTO card_checklists (card_id, title, is_completed, position, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?)',
    [card.id, title, Number(posRow?.pos ?? 0), now, now],
  )
  const item = ((await db.unsafe('SELECT * FROM card_checklists WHERE card_id = ? ORDER BY id DESC LIMIT 1', [card.id])) as unknown as any[])[0]
  return jsonResponse({ item: { ...item, is_completed: Boolean(item.is_completed) } }, 201)
})

route.patch('/checklists/:itemId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const itemId = Number(request.params?.itemId)
  const item = await findOwnedChecklistItem(user.id, itemId)
  if (!item)
    return jsonResponse({ error: 'Checklist item not found' }, 404)

  const body = await readJsonBody(request)
  const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 255) : item.title
  const completed = typeof body.is_completed === 'boolean' ? (body.is_completed ? 1 : 0) : item.is_completed
  await db.unsafe('UPDATE card_checklists SET title = ?, is_completed = ?, updated_at = ? WHERE id = ?', [title, completed, new Date().toISOString(), item.id])
  const updated = ((await db.unsafe('SELECT * FROM card_checklists WHERE id = ? LIMIT 1', [item.id])) as unknown as any[])[0]
  return jsonResponse({ item: { ...updated, is_completed: Boolean(updated.is_completed) } })
})

route.delete('/checklists/:itemId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const itemId = Number(request.params?.itemId)
  const item = await findOwnedChecklistItem(user.id, itemId)
  if (!item)
    return jsonResponse({ error: 'Checklist item not found' }, 404)
  await db.unsafe('DELETE FROM card_checklists WHERE id = ?', [item.id])
  return jsonResponse({ ok: true })
})

// Comments
route.get('/cards/:cardId/comments', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user.id, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)
  const rows = ((await db.unsafe('SELECT * FROM card_comments WHERE card_id = ? ORDER BY id ASC', [card.id])) as unknown as any[]) ?? []
  return jsonResponse({ comments: rows.map(c => ({ ...c, posted_to_github: Boolean(c.posted_to_github) })) })
})

route.post('/cards/:cardId/comments', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user.id, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)

  const body = await readJsonBody(request)
  const text = String(body.body || '').trim()
  if (!text)
    return jsonResponse({ error: 'Comment text is required' }, 400)

  const now = new Date().toISOString()
  await db.unsafe(
    `INSERT INTO card_comments (card_id, user_id, author_name, author_avatar, body, posted_to_github, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    [card.id, user.id, user.name, user.avatar || null, text, now, now],
  )
  let comment = ((await db.unsafe('SELECT * FROM card_comments WHERE card_id = ? ORDER BY id DESC LIMIT 1', [card.id])) as unknown as any[])[0]

  let githubError: string | null = null
  if (body.post_to_github && card.github_issue_number) {
    try {
      comment = await pushCommentToGitHub(comment.id)
    }
    catch (err) {
      githubError = err instanceof Error ? err.message : 'Could not post comment to GitHub'
    }
  }

  await recordActivity({
    workspaceId: card.workspace_id,
    boardId: card.board_id,
    cardId: card.id,
    actorName: user.name,
    action: 'comment.created',
    summary: `Commented on ${card.card_key}${comment.posted_to_github ? ' (posted to GitHub)' : ''}.`,
  })

  return jsonResponse({ comment: { ...comment, posted_to_github: Boolean(comment.posted_to_github) }, githubError }, 201)
})

// Sprints
route.get('/boards/:boardId/sprints', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const board = await findOwnedBoard(user.id, Number(request.params?.boardId))
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)
  const sprints = ((await db.unsafe('SELECT * FROM sprints WHERE board_id = ? ORDER BY id DESC', [board.id])) as unknown as any[]) ?? []
  return jsonResponse({ sprints })
})

route.post('/boards/:boardId/sprints', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const board = await findOwnedBoard(user.id, Number(request.params?.boardId))
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)

  const body = await readJsonBody(request)
  const name = String(body.name || '').trim().slice(0, 120)
  if (!name)
    return jsonResponse({ error: 'Sprint name is required' }, 400)
  const status = ['planned', 'active', 'completed'].includes(String(body.status)) ? String(body.status) : 'planned'
  const now = new Date().toISOString()

  await db.unsafe(
    'INSERT INTO sprints (board_id, name, goal, status, start_date, end_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [board.id, name, body.goal ? String(body.goal).slice(0, 500) : null, status, body.start_date || null, body.end_date || null, now, now],
  )
  const sprint = ((await db.unsafe('SELECT * FROM sprints WHERE board_id = ? ORDER BY id DESC LIMIT 1', [board.id])) as unknown as any[])[0]
  return jsonResponse({ sprint }, 201)
})

route.post('/sprints/:sprintId/start', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const sprint = await findOwnedSprint(user.id, Number(request.params?.sprintId))
  if (!sprint)
    return jsonResponse({ error: 'Sprint not found' }, 404)

  const now = new Date().toISOString()
  await db.unsafe('UPDATE sprints SET status = \'planned\', updated_at = ? WHERE board_id = ? AND status = \'active\'', [now, sprint.board_id])
  await db.unsafe('UPDATE sprints SET status = \'active\', start_date = COALESCE(start_date, ?), updated_at = ? WHERE id = ?', [now.slice(0, 10), now, sprint.id])
  const updated = ((await db.unsafe('SELECT * FROM sprints WHERE id = ? LIMIT 1', [sprint.id])) as unknown as any[])[0]
  return jsonResponse({ sprint: updated })
})

route.post('/sprints/:sprintId/complete', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const sprint = await findOwnedSprint(user.id, Number(request.params?.sprintId))
  if (!sprint)
    return jsonResponse({ error: 'Sprint not found' }, 404)

  const now = new Date().toISOString()
  await db.unsafe('UPDATE sprints SET status = \'completed\', end_date = COALESCE(end_date, ?), updated_at = ? WHERE id = ?', [now.slice(0, 10), now, sprint.id])
  // Move unfinished cards back to backlog (sprint_id = NULL)
  await db.unsafe(
    `UPDATE cards
        SET sprint_id = NULL, updated_at = ?
      WHERE sprint_id = ?
        AND column_id IN (SELECT id FROM board_columns WHERE board_id = ? AND github_state_mapping != 'closed')`,
    [now, sprint.id, sprint.board_id],
  )
  const updated = ((await db.unsafe('SELECT * FROM sprints WHERE id = ? LIMIT 1', [sprint.id])) as unknown as any[])[0]
  return jsonResponse({ sprint: updated })
})

route.delete('/sprints/:sprintId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const sprint = await findOwnedSprint(user.id, Number(request.params?.sprintId))
  if (!sprint)
    return jsonResponse({ error: 'Sprint not found' }, 404)
  await db.unsafe('UPDATE cards SET sprint_id = NULL WHERE sprint_id = ?', [sprint.id])
  await db.unsafe('DELETE FROM sprints WHERE id = ?', [sprint.id])
  return jsonResponse({ ok: true })
})

// GitHub Integration
route.get('/github/status', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const conn = await getWorkspaceConnection(workspace.id)
  if (!conn)
    return jsonResponse({ connected: false, has_env_token: Boolean(process.env.GITHUB_TOKEN), repos: [] })

  const repos = ((await db.unsafe(
    'SELECT * FROM github_repos WHERE connection_id = ? ORDER BY sync_enabled DESC, open_issues_count DESC, full_name ASC',
    [conn.id],
  )) as unknown as any[]) ?? []

  return jsonResponse({
    connected: true,
    id: conn.id,
    account_login: conn.account_login,
    account_avatar: conn.account_avatar,
    token_preview: maskSecret(decryptSecret(conn.access_token)),
    token_scopes: conn.token_scopes,
    watched_orgs: safeJsonArray(conn.watched_orgs_json),
    auto_sync_enabled: Boolean(conn.auto_sync_enabled),
    auto_push_enabled: Boolean(conn.auto_push_enabled),
    sync_prs: Boolean(conn.sync_prs),
    last_synced_at: conn.last_synced_at,
    last_sync_status: conn.last_sync_status,
    last_sync_summary: conn.last_sync_summary,
    has_env_token: Boolean(process.env.GITHUB_TOKEN),
    repos,
  })
})

route.post('/github/connect', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const body = await readJsonBody(request)
  const token = String(body.use_env_token ? (process.env.GITHUB_TOKEN || '') : (body.access_token || '')).trim()
  if (!token)
    return jsonResponse({ error: 'A GitHub personal access token is required' }, 400)

  try {
    const watchedOrgs = Array.isArray(body.watched_orgs)
      ? body.watched_orgs.map(String).filter(Boolean)
      : (typeof body.watched_orgs === 'string'
          ? body.watched_orgs.split(',').map((s: string) => s.trim()).filter(Boolean)
          : [])

    const result = await connectGitHubAccount({
      workspaceId: workspace.id,
      userId: user.id,
      actorName: user.name,
      accessToken: token,
      watchedOrgs,
      autoSyncEnabled: body.auto_sync_enabled !== false,
      autoPushEnabled: body.auto_push_enabled !== false,
      syncPrs: body.sync_prs === true,
      webhookSecret: body.webhook_secret ? String(body.webhook_secret).trim() : null,
    })

    return jsonResponse({
      ok: true,
      account_login: result.connection.account_login,
      orgs: result.orgs,
      repos: result.repos,
    })
  }
  catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'GitHub connection failed' }, 400)
  }
})

route.patch('/github/settings', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const conn = await getWorkspaceConnection(workspace.id)
  if (!conn)
    return jsonResponse({ error: 'GitHub not connected' }, 404)

  const body = await readJsonBody(request)
  const autoSync = typeof body.auto_sync_enabled === 'boolean' ? (body.auto_sync_enabled ? 1 : 0) : conn.auto_sync_enabled
  const autoPush = typeof body.auto_push_enabled === 'boolean' ? (body.auto_push_enabled ? 1 : 0) : conn.auto_push_enabled
  const syncPrs = typeof body.sync_prs === 'boolean' ? (body.sync_prs ? 1 : 0) : conn.sync_prs
  const watchedJson = body.watched_orgs !== undefined
    ? JSON.stringify(Array.isArray(body.watched_orgs) ? body.watched_orgs.map(String).filter(Boolean) : [])
    : conn.watched_orgs_json

  await db.unsafe(
    'UPDATE github_connections SET auto_sync_enabled = ?, auto_push_enabled = ?, sync_prs = ?, watched_orgs_json = ?, updated_at = ? WHERE id = ?',
    [autoSync, autoPush, syncPrs, watchedJson, new Date().toISOString(), conn.id],
  )
  return jsonResponse({ ok: true })
})

route.delete('/github/disconnect', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const conn = await getWorkspaceConnection(workspace.id)
  if (!conn)
    return jsonResponse({ ok: true })
  await db.unsafe('DELETE FROM github_repos WHERE connection_id = ?', [conn.id])
  await db.unsafe('DELETE FROM github_connections WHERE id = ?', [conn.id])
  return jsonResponse({ ok: true })
})

route.post('/github/discover', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const conn = await getWorkspaceConnection(workspace.id)
  if (!conn)
    return jsonResponse({ error: 'Connect a GitHub account first' }, 400)
  try {
    const repos = await discoverRepositories(conn.id)
    return jsonResponse({ ok: true, repos })
  }
  catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Repository discovery failed' }, 400)
  }
})

route.patch('/github/repos/:repoId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const conn = await getWorkspaceConnection(workspace.id)
  if (!conn)
    return jsonResponse({ error: 'GitHub not connected' }, 404)

  const repoId = Number(request.params?.repoId)
  const repo = ((await db.unsafe('SELECT * FROM github_repos WHERE id = ? AND connection_id = ? LIMIT 1', [repoId, conn.id])) as unknown as any[])[0]
  if (!repo)
    return jsonResponse({ error: 'Repository not found' }, 404)

  const body = await readJsonBody(request)
  const syncEnabled = typeof body.sync_enabled === 'boolean' ? (body.sync_enabled ? 1 : 0) : repo.sync_enabled
  const autoCreateBoard = typeof body.auto_create_board === 'boolean' ? (body.auto_create_board ? 1 : 0) : repo.auto_create_board
  const boardId = body.board_id !== undefined ? (body.board_id ? Number(body.board_id) : null) : repo.board_id

  await db.unsafe(
    'UPDATE github_repos SET sync_enabled = ?, auto_create_board = ?, board_id = ?, updated_at = ? WHERE id = ?',
    [syncEnabled, autoCreateBoard, boardId, new Date().toISOString(), repo.id],
  )
  const updated = ((await db.unsafe('SELECT * FROM github_repos WHERE id = ? LIMIT 1', [repo.id])) as unknown as any[])[0]
  return jsonResponse({ repo: updated })
})

route.post('/github/sync', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const conn = await getWorkspaceConnection(workspace.id)
  if (!conn)
    return jsonResponse({ error: 'Connect a GitHub account first' }, 400)

  const body = await readJsonBody(request)
  try {
    if (body.repo_id) {
      const result = await syncSingleRepo(conn.id, Number(body.repo_id), { forceFull: body.force === true })
      return jsonResponse({ ok: true, result })
    }
    const summary = await syncAllEnabledRepos(conn.id, {
      enableAll: body.enable_all === true,
      forceFull: body.force === true,
      actorName: user.name,
    })
    return jsonResponse({ ok: true, ...summary })
  }
  catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Sync failed' }, 400)
  }
})

// Public inbound GitHub webhook receiver (HMAC-SHA256 verified)
route.post('/webhooks/github', async (request: any) => {
  const rawBody = typeof request?.text === 'function'
    ? await request.text()
    : JSON.stringify(request?.jsonBody ?? {})
  const headers = request?.headers
  const eventName = String(
    (typeof headers?.get === 'function' ? headers.get('x-github-event') : headers?.['x-github-event']) || '',
  ).trim()
  const sig = (typeof headers?.get === 'function' ? headers.get('x-hub-signature-256') : headers?.['x-hub-signature-256']) || ''

  let payload: Record<string, any> = {}
  try {
    payload = rawBody ? JSON.parse(rawBody) : {}
  }
  catch {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400)
  }

  const secret = String(process.env.GITHUB_WEBHOOK_SECRET || '').trim()
  if (secret && !verifyGitHubWebhookSignature(secret, rawBody, sig))
    return jsonResponse({ error: 'Invalid signature' }, 401)

  if (!eventName || eventName === 'ping')
    return jsonResponse({ ok: true, event: eventName || 'ping' })

  const result = await processGitHubWebhook(eventName, payload)
  return jsonResponse({ ok: true, ...result })
})
