import { createSprint, transitionSprint } from '../app/Support/sprints'
import { publishWorkspaceEvent, subscribeWorkspaceEvents } from '../app/Support/events'
import { teamBoards, transferBoard } from '../app/Support/teams'
import type { BulkResult, CardIdentity } from '../resources/shared/contracts'
import { allocateCardKey, cardStats, compactLane, deployments, first, invalid, placeCard, rows, validCount, validDate, validateCardFields } from '../app/Support/cards'
import process from 'node:process'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { PublishConflict } from '../app/Services/GitHub/push'
import { verifyGitHubWebhookSignature } from '../app/Services/GitHub/client'
import {
  connectGitHubAccount,
  discoverRepositories,
  getWorkspaceConnection,
  processGitHubWebhook,
  remapRepository,
  pushCardToGitHub,
  pushCommentToGitHub,
  syncAllEnabledRepos,
  syncSingleRepo,
  syncSprintToGitHubMilestone,
} from '../app/Services/GitHub/sync'
import {
  canManageWorkspace,
  createDefaultColumns,
  currentUser,
  deriveKeyPrefix,
  ensureTeamMemberBoard,
  ensureUserWorkspace,
  findOwnedBoard,
  findOwnedCard,
  findOwnedChecklistItem,
  findOwnedColumn,
  inferStateCategory,
  jsonResponse,
  readJsonBody,
  recordActivity,
  resolveUserTeamContext,
  slugify,
  STATE_CATEGORIES,
} from '../app/Support/access'
import { assertGitHubKey, decryptSecret, encryptSecret, maskSecret } from '../app/Support/crypto'

if (process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production')
  assertGitHubKey()

function publicRepo(row: object) {
  const repo: Record<string, unknown> = { ...row }
  delete repo.sync_lock
  delete repo.sync_lock_at
  return repo
}

function publicComment(row: object, reactions?: Array<{ emoji: string, count: number, reacted: boolean }>) {
  const comment: Record<string, unknown> = { ...row }
  delete comment.github_push_id
  return { ...comment, posted_to_github: Boolean(comment.posted_to_github), ...(reactions ? { reactions } : {}) }
}

const RELATION_INVERSE: Record<string, string> = {
  blocks: 'blocked_by',
  blocked_by: 'blocks',
  relates_to: 'relates_to',
  duplicate_of: 'duplicated_by',
}

async function hydrateCommentReactions(commentIds: number[], userId: number): Promise<Map<number, Array<{ emoji: string, count: number, reacted: boolean }>>> {
  const map = new Map<number, Array<{ emoji: string, count: number, reacted: boolean }>>()
  if (!commentIds.length)
    return map
  const placeholders = commentIds.map(() => '?').join(',')
  const reactionRows = await rows<{ comment_id: number, user_id: number, emoji: string }>(
    `SELECT comment_id, user_id, emoji FROM card_comment_reactions WHERE comment_id IN (${placeholders}) ORDER BY id ASC`,
    commentIds,
  )
  const grouped = new Map<number, Map<string, { count: number, reacted: boolean }>>()
  for (const r of reactionRows) {
    let byEmoji = grouped.get(r.comment_id)
    if (!byEmoji) {
      byEmoji = new Map()
      grouped.set(r.comment_id, byEmoji)
    }
    const cur = byEmoji.get(r.emoji) ?? { count: 0, reacted: false }
    cur.count++
    if (Number(r.user_id) === Number(userId))
      cur.reacted = true
    byEmoji.set(r.emoji, cur)
  }
  for (const [cid, byEmoji] of grouped)
    map.set(cid, [...byEmoji.entries()].map(([emoji, info]) => ({ emoji, count: info.count, reacted: info.reacted })))
  return map
}

async function hydrateCardRelations(cardId: number) {
  const outgoing = await rows<any>(
    `SELECT r.id, r.relation_type, c.id AS card_id, c.board_id, c.card_key, c.title, c.priority, c.column_id
     FROM card_relations r
     JOIN cards c ON c.id = r.target_card_id AND c.is_archived = 0
     WHERE r.source_card_id = ?
     ORDER BY r.id ASC`,
    [cardId],
  )
  const incoming = await rows<any>(
    `SELECT r.id, r.relation_type, c.id AS card_id, c.board_id, c.card_key, c.title, c.priority, c.column_id
     FROM card_relations r
     JOIN cards c ON c.id = r.source_card_id AND c.is_archived = 0
     WHERE r.target_card_id = ?
     ORDER BY r.id ASC`,
    [cardId],
  )
  return [
    ...outgoing.map(r => ({ ...r, direction: 'outgoing' as const })),
    ...incoming.map(r => ({ ...r, relation_type: RELATION_INVERSE[r.relation_type] ?? r.relation_type, direction: 'incoming' as const })),
  ]
}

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
  options: { compact?: boolean, subIssues?: { total: number, done: number }, blockedByCount?: number } = {},
) {
  const labels = safeJsonArray(row.labels_json)
  const card: CardIdentity & Record<string, any> = { ...row }
  delete card.github_push_id
  delete card.github_push_started_at
  delete card.labels_json
  if (options.compact)
    card.description = String(card.description ?? '').slice(0, 240)
  return {
    ...card,
    labels,
    is_archived: Boolean(row.is_archived),
    github_is_pr: Boolean(row.github_is_pr),
    checklist_total: checklistStats?.total ?? 0,
    checklist_done: checklistStats?.done ?? 0,
    comment_count: commentCount,
    sub_issue_total: options.subIssues?.total ?? 0,
    sub_issue_done: options.subIssues?.done ?? 0,
    blocked_by_count: options.blockedByCount ?? 0,
  }
}

async function formatUpdatedCard(card: CardIdentity) {
  const counts = await cardStats(card.id)
  return formatCard(card, counts, counts?.comments)
}

function pageOptions(request: any) {
  const params = new URL(request.url, 'http://localhost').searchParams
  const compact = ['true', '1'].includes(params.get('compact') || '')
  const archived = ['true', '1'].includes(params.get('archived') || '')
  const rawLimit = Number(params.get('limit'))
  const limit = params.has('limit') ? Math.max(1, Math.min(250, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 50)) : -1
  const rawOffset = Number(params.get('offset'))
  const offset = Math.max(0, Number.isFinite(rawOffset) ? Math.trunc(rawOffset) : 0)
  return { compact, archived, limit, offset }
}

async function hydrateCardCounts(cardIds: number[]) {
  const checklistMap = new Map<number, { total: number, done: number }>()
  const commentMap = new Map<number, number>()
  const subIssueMap = new Map<number, { total: number, done: number }>()
  const blockedByMap = new Map<number, number>()
  if (!cardIds.length)
    return { checklistMap, commentMap, subIssueMap, blockedByMap }
  const pageIds = JSON.stringify(cardIds)
  const [checkRows, commentRows, subRows, blockedRows] = await Promise.all([
    rows<{ card_id: number, total: number, done: number }>(
      `SELECT card_id, COUNT(*) AS total, SUM(is_completed = 1) AS done FROM card_checklists
       WHERE card_id IN (SELECT value FROM json_each(?)) GROUP BY card_id`, [pageIds]),
    rows<{ card_id: number, n: number }>(
      `SELECT card_id, COUNT(*) AS n FROM card_comments
       WHERE card_id IN (SELECT value FROM json_each(?)) GROUP BY card_id`, [pageIds]),
    rows<{ parent_card_id: number, total: number, done: number }>(
      `SELECT c.parent_card_id, COUNT(*) AS total,
              SUM(CASE WHEN col.state_category IN ('completed', 'canceled') OR (col.state_category IS NULL AND col.github_state_mapping = 'closed') THEN 1 ELSE 0 END) AS done
         FROM cards c
         JOIN board_columns col ON col.id = c.column_id
        WHERE c.is_archived = 0 AND c.parent_card_id IN (SELECT value FROM json_each(?))
        GROUP BY c.parent_card_id`, [pageIds]),
    rows<{ card_id: number, n: number }>(
      `SELECT r.target_card_id AS card_id, COUNT(*) AS n
         FROM card_relations r
         JOIN cards src ON src.id = r.source_card_id AND src.is_archived = 0
         JOIN board_columns col ON col.id = src.column_id
        WHERE r.relation_type = 'blocks'
          AND r.target_card_id IN (SELECT value FROM json_each(?))
          AND NOT (col.state_category IN ('completed', 'canceled') OR (col.state_category IS NULL AND col.github_state_mapping = 'closed'))
        GROUP BY r.target_card_id`, [pageIds]),
  ])
  for (const r of (checkRows ?? []))
    checklistMap.set(Number(r.card_id), { total: Number(r.total || 0), done: Number(r.done || 0) })
  for (const r of (commentRows ?? []))
    commentMap.set(Number(r.card_id), Number(r.n || 0))
  for (const r of (subRows ?? []))
    subIssueMap.set(Number(r.parent_card_id), { total: Number(r.total || 0), done: Number(r.done || 0) })
  for (const r of (blockedRows ?? []))
    blockedByMap.set(Number(r.card_id), Number(r.n || 0))
  return { checklistMap, commentMap, subIssueMap, blockedByMap }
}

async function hasParentCycle(cardId: number, candidateParentId: number): Promise<boolean> {
  const ancestors = await rows<{ id: number, depth: number }>(
    `WITH RECURSIVE chain(id, depth) AS (
       SELECT parent_card_id, 1 FROM cards WHERE id = ? AND parent_card_id IS NOT NULL
       UNION ALL
       SELECT c.parent_card_id, chain.depth + 1
         FROM cards c JOIN chain ON c.id = chain.id
        WHERE c.parent_card_id IS NOT NULL AND chain.depth < 10
     ) SELECT id, depth FROM chain`,
    [candidateParentId],
  )
  return ancestors.some(a => Number(a.id) === Number(cardId)) || ancestors.some(a => Number(a.depth) >= 10)
}

async function deleteCardInTx(cardId: number): Promise<void> {
  await db.unsafe(
    'DELETE FROM card_comment_reactions WHERE comment_id IN (SELECT id FROM card_comments WHERE card_id = ?)',
    [cardId],
  )
  await db.unsafe('DELETE FROM deployment_cards WHERE card_id = ?', [cardId])
  await db.unsafe('DELETE FROM github_comment_tombstones WHERE card_id = ?', [cardId])
  await db.unsafe('DELETE FROM card_checklists WHERE card_id = ?', [cardId])
  await db.unsafe('DELETE FROM card_comments WHERE card_id = ?', [cardId])
  await db.unsafe('DELETE FROM card_relations WHERE source_card_id = ? OR target_card_id = ?', [cardId, cardId])
  await db.unsafe('UPDATE cards SET parent_card_id = NULL, revision = revision + 1 WHERE parent_card_id = ?', [cardId])
  await db.unsafe('DELETE FROM cards WHERE id = ?', [cardId])
}

async function hydrateBoardData(boardId: number, options: ReturnType<typeof pageOptions>) {
  const archivedFlag = options.archived ? 1 : 0
  const [rawColumns, rawCards, sprints] = await Promise.all([
    db.unsafe(
      'SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC',
      [boardId],
    ) as unknown as Promise<any[]>,
    db.unsafe(
      options.compact
        ? `SELECT id, board_id, column_id, sprint_id, parent_card_id, card_key, title, substr(description,1,240) AS description,
            priority, card_type, position, story_points, due_date, completed_at, assignee_name, assignee_avatar, assignee_user_id,
            labels_json, cover_color, is_archived, github_repo, github_issue_number, github_url, github_state, github_is_pr,
            github_pr_number, github_pr_url, github_pr_state, github_branch,
            github_assignee, github_sync_status, github_sync_error, github_synced_at, revision, created_at, updated_at
            FROM cards WHERE board_id = ? AND is_archived = ? ORDER BY position, id DESC LIMIT ? OFFSET ?`
        : 'SELECT * FROM cards WHERE board_id = ? AND is_archived = ? ORDER BY position, id DESC LIMIT ? OFFSET ?',
      [boardId, archivedFlag, options.limit < 0 ? -1 : options.limit + 1, options.offset],
    ) as unknown as Promise<any[]>,
    db.unsafe(
      'SELECT * FROM sprints WHERE board_id = ? ORDER BY CASE status WHEN \'active\' THEN 0 WHEN \'planned\' THEN 1 ELSE 2 END, id DESC',
      [boardId],
    ) as unknown as Promise<any[]>,
  ])
  const { checklistMap, commentMap, subIssueMap, blockedByMap } = await hydrateCardCounts(rawCards.map(c => Number(c.id)))

  const hasMore = options.limit > 0 && rawCards.length > options.limit
  if (hasMore)
    rawCards.pop()
  const columns = (rawColumns ?? []).map(col => ({
    ...col,
    state_category: inferStateCategory(col.name, col.github_state_mapping, col.state_category),
  }))
  const cards = (rawCards ?? []).map(c => formatCard(c, checklistMap.get(Number(c.id)), commentMap.get(Number(c.id)) ?? 0, {
    compact: options.compact,
    subIssues: subIssueMap.get(Number(c.id)),
    blockedByCount: blockedByMap.get(Number(c.id)) ?? 0,
  }))
  return { columns, cards, sprints: sprints ?? [], nextOffset: hasMore ? options.offset + options.limit : null }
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

  const teamContext = await resolveUserTeamContext(user.id, request)
  const workspace = await ensureUserWorkspace(user, request, teamContext)

  const manager = !teamContext.activeTeam || ['owner', 'admin'].includes(teamContext.activeTeam.role)
  const closedSql = `(col.state_category IN ('completed', 'canceled') OR (col.state_category IS NULL AND col.github_state_mapping = 'closed'))`
  const openSql = `NOT ${closedSql}`
  const startedSql = `(col.state_category = 'started' OR (col.state_category IS NULL AND col.slug = 'in-progress'))`
  const [boards, activities, conn, statsRows, priorityRows] = await Promise.all([
    db.unsafe(
      `SELECT b.*,
              (SELECT COUNT(*) FROM cards c WHERE c.board_id = b.id AND c.is_archived = 0) AS card_count,
              (SELECT COUNT(*) FROM cards c
                 JOIN board_columns col ON col.id = c.column_id
                WHERE c.board_id = b.id AND c.is_archived = 0 AND ${openSql}) AS open_count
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
         SUM(CASE WHEN ${closedSql} THEN 1 ELSE 0 END) AS done_cards,
         SUM(CASE WHEN ${startedSql} AND ${openSql} THEN 1 ELSE 0 END) AS in_progress_cards,
         SUM(CASE WHEN c.priority = 'urgent' AND ${openSql} THEN 1 ELSE 0 END) AS urgent_open,
         SUM(CASE WHEN c.github_issue_number IS NOT NULL THEN 1 ELSE 0 END) AS github_synced_cards
       FROM cards c
       JOIN boards b ON b.id = c.board_id
       JOIN board_columns col ON col.id = c.column_id
      WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0`,
      [workspace.id],
    ) as unknown as Promise<any[]>,
    db.unsafe(
      `SELECT c.priority, COUNT(*) AS count
         FROM cards c
         JOIN boards b ON b.id = c.board_id
         JOIN board_columns col ON col.id = c.column_id
        WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0 AND ${openSql}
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
          token_preview: manager ? maskSecret(decryptSecret(conn.access_token)) : undefined,
          token_scopes: conn.token_scopes,
          watched_orgs: safeJsonArray(conn.watched_orgs_json),
          auto_sync_enabled: Boolean(conn.auto_sync_enabled),
          auto_push_enabled: Boolean(conn.auto_push_enabled),
          sync_interval_minutes: conn.sync_interval_minutes,
          webhook_configured: Boolean(conn.webhook_secret),
          sync_prs: Boolean(conn.sync_prs),
          last_synced_at: conn.last_synced_at,
          last_sync_status: conn.last_sync_status,
          last_sync_summary: conn.last_sync_summary,
          has_env_token: Boolean(manager && process.env.GITHUB_TOKEN && process.env.PROJECTSHQ_GITHUB_WORKSPACE === workspace.slug),
          repos: repos.map(publicRepo),
        }
      : {
          connected: false,
          has_env_token: Boolean(manager && process.env.GITHUB_TOKEN && process.env.PROJECTSHQ_GITHUB_WORKSPACE === workspace.slug),
          repos: [],
        },
  })
})

route.patch('/workspace', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  if (!await canManageWorkspace(user.id, workspace.id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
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

route.get('/team/boards', request => teamBoards(request, false))
route.post('/team/boards', request => teamBoards(request, true))
route.get('/workspace/transfer', request => transferBoard(request, false))
route.post('/workspace/transfer', request => transferBoard(request, true))

route.post('/team/members/:userId/board', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const targetUserId = Number(request.params?.userId)
  if (!Number.isFinite(targetUserId) || targetUserId <= 0)
    return jsonResponse({ error: 'Invalid team member id' }, 400)

  const teamContext = await resolveUserTeamContext(user.id, request)
  const workspace = await ensureUserWorkspace(user, request, teamContext)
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

  return db.transaction(async () => {
    if (body.github_repo_full_name && !await canManageWorkspace(user.id, workspace.id))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
    const baseSlug = slugify(name).replace(/^member-(\d+)$/, 'board-member-$1')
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

    publishWorkspaceEvent({ type: 'board.updated', workspaceId: workspace.id, boardId: board.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ board, columns }, 201)
  })
})

route.get('/boards/:boardId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const boardId = Number(request.params?.boardId)
  const board = await findOwnedBoard(user, boardId)
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)

  const data = await hydrateBoardData(board.id, pageOptions(request))
  return jsonResponse({ board, ...data })
})

route.patch('/boards/:boardId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const boardId = Number(request.params?.boardId)
  const board = await findOwnedBoard(user, boardId)
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)

  const body = await readJsonBody(request)
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : board.name
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : board.description
  const color = typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color : board.color
  const icon = typeof body.icon === 'string' && body.icon.trim() ? body.icon.trim().slice(0, 40) : board.icon
  const defaultView = ['board', 'list', 'sprints', 'roadmap'].includes(String(body.default_view)) ? String(body.default_view) : (board.default_view || 'board')
  if (body.github_repo_full_name !== undefined && !await canManageWorkspace(user.id, board.workspace_id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const githubRepo = body.github_repo_full_name !== undefined
    ? (body.github_repo_full_name ? String(body.github_repo_full_name).trim().slice(0, 255) : null)
    : board.github_repo_full_name
  const now = new Date().toISOString()

  await db.unsafe(
    'UPDATE boards SET name = ?, description = ?, color = ?, icon = ?, default_view = ?, github_repo_full_name = ?, updated_at = ? WHERE id = ?',
    [name, description, color, icon, defaultView, githubRepo, now, board.id],
  )
  const updated = ((await db.unsafe('SELECT * FROM boards WHERE id = ? LIMIT 1', [board.id])) as unknown as any[])[0]
  publishWorkspaceEvent({ type: 'board.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ board: updated })
})

route.post('/boards/reorder', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const body = await readJsonBody(request)
  const rawIds = Array.isArray(body.board_ids) ? body.board_ids.map(Number).filter(n => Number.isSafeInteger(n) && n > 0) : []
  const existing = await rows<{ id: number }>(
    'SELECT id FROM boards WHERE workspace_id = ? AND is_archived = 0 AND member_user_id IS NULL ORDER BY position ASC, id ASC',
    [workspace.id],
  )
  const validSet = new Set(existing.map(b => Number(b.id)))
  const ordered: number[] = []
  const seen = new Set<number>()
  for (const id of rawIds) {
    if (validSet.has(id) && !seen.has(id)) {
      seen.add(id)
      ordered.push(id)
    }
  }
  for (const b of existing) {
    const id = Number(b.id)
    if (!seen.has(id)) {
      seen.add(id)
      ordered.push(id)
    }
  }
  const now = new Date().toISOString()
  await db.transaction(async () => {
    for (let i = 0; i < ordered.length; i++)
      await db.unsafe('UPDATE boards SET position = ?, updated_at = ? WHERE id = ? AND workspace_id = ?', [i, now, ordered[i], workspace.id])
  })
  publishWorkspaceEvent({ type: 'board.updated', workspaceId: workspace.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, board_ids: ordered })
})

route.post('/boards/:boardId/unarchive', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const boardId = Number(request.params?.boardId)
  const board = await first('SELECT * FROM boards WHERE id = ?', [boardId])
  if (!board || !await canManageWorkspace(user.id, board.workspace_id))
    return jsonResponse({ error: 'Board not found' }, 404)
  const now = new Date().toISOString()
  const updated = await first('UPDATE boards SET is_archived = 0, updated_at = ? WHERE id = ? RETURNING *', [now, board.id])
  publishWorkspaceEvent({ type: 'board.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, board: updated })
})

route.delete('/boards/:boardId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const boardId = Number(request.params?.boardId)
  const board = await findOwnedBoard(user, boardId)
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)
  if (!await canManageWorkspace(user.id, board.workspace_id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

  const now = new Date().toISOString()
  await db.transaction(async () => {
    await db.unsafe('UPDATE github_repos SET board_id = NULL, sync_enabled = 0, updated_at = ? WHERE board_id = ?', [now, board.id])
    await db.unsafe('UPDATE boards SET is_archived = 1, updated_at = ? WHERE id = ?', [now, board.id])
  })
  publishWorkspaceEvent({ type: 'board.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true })
})

// Columns
route.post('/boards/:boardId/columns', async (request: any) => {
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
})

route.post('/boards/:boardId/columns/reorder', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const board = await findOwnedBoard(user, Number(request.params?.boardId))
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)
  const body = await readJsonBody(request)
  const submitted = Array.isArray(body.column_ids)
    ? [...new Set<number>(body.column_ids.map(Number).filter(n => Number.isSafeInteger(n) && n > 0))]
    : []
  if (!submitted.length)
    return invalid('column_ids', 'Provide an ordered list of column IDs.')
  const now = new Date().toISOString()
  await db.transaction(async () => {
    const existing = await rows<{ id: number }>('SELECT id FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [board.id])
    const validSet = new Set(existing.map(c => Number(c.id)))
    const ordered = [
      ...submitted.filter(id => validSet.has(id)),
      ...existing.map(c => Number(c.id)).filter(id => !submitted.includes(id)),
    ]
    for (let i = 0; i < ordered.length; i++) {
      await db.unsafe('UPDATE board_columns SET position = ?, updated_at = ? WHERE id = ? AND board_id = ?', [i, now, ordered[i], board.id])
    }
  })
  const columns = await rows('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [board.id])
  publishWorkspaceEvent({ type: 'column.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, columns })
})

route.patch('/columns/:columnId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const colId = Number(request.params?.columnId)
  const col = await findOwnedColumn(user, colId)
  if (!col)
    return jsonResponse({ error: 'Column not found' }, 404)

  const body = await readJsonBody(request)
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : col.name
  const color = typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color : col.color
  if (!validCount(body.wip_limit))
    return invalid('wip_limit', 'Use a nonnegative whole number for the WIP limit.')
  const wipLimit = body.wip_limit !== undefined ? (body.wip_limit === null || body.wip_limit === '' ? null : Math.max(0, Number(body.wip_limit))) : col.wip_limit
  const ghState = body.github_state_mapping === 'open' || body.github_state_mapping === 'closed' || body.github_state_mapping === 'none'
    ? body.github_state_mapping
    : col.github_state_mapping
  const ghLabel = body.github_label_mapping !== undefined ? (body.github_label_mapping ? String(body.github_label_mapping).trim().slice(0, 80) : null) : col.github_label_mapping
  const stateCategory = typeof body.state_category === 'string' && STATE_CATEGORIES.includes(body.state_category as any)
    ? body.state_category
    : (col.state_category || inferStateCategory(name, ghState))

  await db.unsafe(
    'UPDATE board_columns SET name = ?, slug = ?, color = ?, wip_limit = ?, state_category = ?, github_state_mapping = ?, github_label_mapping = ?, updated_at = ? WHERE id = ?',
    [name, slugify(name), color, wipLimit, stateCategory, ghState, ghLabel, new Date().toISOString(), col.id],
  )
  const updated = ((await db.unsafe('SELECT * FROM board_columns WHERE id = ? LIMIT 1', [col.id])) as unknown as any[])[0]
  const board = await first('SELECT workspace_id FROM boards WHERE id = ?', [col.board_id])
  if (board)
    publishWorkspaceEvent({ type: 'column.updated', workspaceId: board.workspace_id, boardId: col.board_id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ column: updated })
})

route.delete('/columns/:columnId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const colId = Number(request.params?.columnId)
  const col = await findOwnedColumn(user, colId)
  if (!col)
    return jsonResponse({ error: 'Column not found' }, 404)

  const board = await first('SELECT workspace_id FROM boards WHERE id = ?', [col.board_id])
  const res = await db.transaction(async () => {
    const siblings = ((await db.unsafe('SELECT id FROM board_columns WHERE board_id = ? AND id != ? ORDER BY position ASC', [col.board_id, col.id])) as unknown as Array<{ id: number }>) ?? []
    const fallbackSibling = siblings[0]
    if (!fallbackSibling)
      return jsonResponse({ error: 'A board must keep at least one column' }, 400)

    await db.unsafe('UPDATE cards SET column_id = ?, revision = revision + 1 WHERE column_id = ?', [fallbackSibling.id, col.id])
    await compactLane(fallbackSibling.id)
    await db.unsafe('DELETE FROM board_columns WHERE id = ?', [col.id])
    return jsonResponse({ ok: true })
  })
  if (res.status === 200 && board)
    publishWorkspaceEvent({ type: 'column.updated', workspaceId: board.workspace_id, boardId: col.board_id, actorUserId: user.id, actorName: user.name })
  return res
})

// Cards
route.get('/boards/:boardId/cards', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const board = await findOwnedBoard(user, Number(request.params?.boardId))
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)
  const data = await hydrateBoardData(board.id, pageOptions(request))
  return jsonResponse(data)
})

route.post('/boards/:boardId/cards', async (request: any) => {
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
    const cardKey = await allocateCardKey(board)
    const posRow = ((await db.unsafe('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE column_id = ?', [columnId])) as unknown as Array<{ pos: number }>)[0]
    const priority = ['urgent', 'high', 'medium', 'low'].includes(String(body.priority))
      ? String(body.priority)
      : (tpl && ['urgent', 'high', 'medium', 'low'].includes(String(tpl.default_priority)) ? String(tpl.default_priority) : 'medium')
    const cardType = body.card_type ?? tpl?.default_card_type ?? 'task'
    const bodyLabels = safeJsonArray(body.labels)
    const labels = bodyLabels.length > 0 ? bodyLabels : (tpl ? safeJsonArray(tpl.labels_json) : [])
    const description = typeof body.description === 'string' && body.description.trim()
      ? body.description
      : (typeof body.description === 'string' && !tpl ? body.description : String(tpl?.description ?? ''))
    const sprintId = body.sprint_id ? Number(body.sprint_id) : null
    const storyPoints = body.story_points !== undefined && body.story_points !== null && body.story_points !== '' ? Math.max(0, Number(body.story_points)) : null
    const dueDate = typeof body.due_date === 'string' && body.due_date.trim() ? body.due_date.trim().slice(0, 40) : null
    const assignee = typeof body.assignee_name === 'string' && body.assignee_name.trim() ? body.assignee_name.trim().slice(0, 120) : null
    const now = new Date().toISOString()
    const targetCol = columns.find(c => Number(c.id) === columnId)
    const initialCompletedAt = targetCol && (targetCol.state_category === 'completed' || targetCol.github_state_mapping === 'closed') ? now : null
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
})

route.get('/cards/:cardId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)

  const checklists = ((await db.unsafe('SELECT * FROM card_checklists WHERE card_id = ? ORDER BY position ASC, id ASC', [card.id])) as unknown as any[]) ?? []
  const comments = ((await db.unsafe('SELECT * FROM card_comments WHERE card_id = ? ORDER BY id ASC', [card.id])) as unknown as any[]) ?? []
  const activities = ((await db.unsafe('SELECT * FROM activity_logs WHERE card_id = ? ORDER BY id DESC LIMIT 20', [card.id])) as unknown as any[]) ?? []
  const reactionMap = await hydrateCommentReactions(comments.map(c => Number(c.id)), user.id)
  const relations = await hydrateCardRelations(card.id)
  const subIssues = await rows(
    'SELECT id, board_id, column_id, card_key, title, priority, assignee_name, is_archived FROM cards WHERE parent_card_id = ? AND is_archived = 0 ORDER BY position ASC, id ASC',
    [card.id],
  )

  return jsonResponse({
    card: formatCard(card, { total: checklists.length, done: checklists.filter(i => Boolean(i.is_completed)).length }, comments.length),
    checklists: checklists.map(i => ({ ...i, is_completed: Boolean(i.is_completed) })),
    comments: comments.map(c => publicComment(c, reactionMap.get(Number(c.id)) ?? [])),
    activities,
    relations,
    sub_issues: subIssues,
    deployments: await deployments(card.id),
  })
})

route.post('/cards/:cardId/relations', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card || card.is_archived)
    return jsonResponse({ error: 'Card not found' }, 404)
  const body = await readJsonBody(request)
  const targetId = Number(body.target_card_id)
  const relationType = String(body.relation_type || '').trim()
  if (!Number.isSafeInteger(targetId) || targetId <= 0 || targetId === card.id)
    return invalid('target_card_id', 'Choose another issue to link.')
  if (!['blocks', 'blocked_by', 'relates_to', 'duplicate_of'].includes(relationType))
    return invalid('relation_type', 'Choose blocks, blocked_by, relates_to, or duplicate_of.')
  const target = await findOwnedCard(user, targetId)
  if (!target || target.workspace_id !== card.workspace_id)
    return jsonResponse({ error: 'Target card not found' }, 404)
  const now = new Date().toISOString()
  // Canonicalize directional & symmetric relations so inverse duplicates can never accumulate.
  let sourceId = card.id
  let destId = target.id
  let storedType = relationType
  if (relationType === 'blocked_by') {
    sourceId = target.id
    destId = card.id
    storedType = 'blocks'
  }
  else if (relationType === 'relates_to' && sourceId > destId) {
    sourceId = target.id
    destId = card.id
  }
  await db.unsafe(
    `INSERT OR IGNORE INTO card_relations (source_card_id, target_card_id, relation_type, created_by, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [sourceId, destId, storedType, user.id, now],
  )
  await recordActivity({
    workspaceId: card.workspace_id,
    boardId: card.board_id,
    cardId: card.id,
    actorName: user.name,
    action: 'card.relation_added',
    summary: `Linked ${card.card_key} (${relationType.replace('_', ' ')}) ${target.card_key}.`,
    metadata: { target_card_id: target.id, relation_type: relationType },
  })
  publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ relations: await hydrateCardRelations(card.id) }, 201)
})

route.delete('/cards/:cardId/relations/:relationId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)
  const relId = Number(request.params?.relationId)
  await db.unsafe(
    'DELETE FROM card_relations WHERE id = ? AND (source_card_id = ? OR target_card_id = ?)',
    [relId, card.id, card.id],
  )
  publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, relations: await hydrateCardRelations(card.id) })
})

async function editCard(request: any, move: boolean) {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const input = await readJsonBody(request)
  const body = move ? { column_id: input.column_id ?? null, position: input.position ?? 0, revision: input.revision } : input
  const result = await db.transaction(async () => {
    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card || card.is_archived)
      return jsonResponse({ error: 'Card not found' }, 404)
    if (body.skip_github_push !== undefined && typeof body.skip_github_push !== 'boolean')
      return invalid('skip_github_push', 'Use true or false for this edit.')
    if (!Number.isSafeInteger(body.revision))
      return invalid('revision', 'Supply the revision returned with the card.')
    if (body.revision !== card.revision)
      return jsonResponse({ error: 'This card has changed. Reload it before saving.', revision: card.revision }, 409)
    const error = await validateCardFields(card.board_id, body, card.sprint_id)
    if (error)
      return error
    const col = Number(body.column_id ?? card.column_id)
    const changedLane = col !== card.column_id
    if (changedLane || move)
      await placeCard(card, col, Number(body.position ?? 0))
    const push = Boolean(card.github_issue_number && body.skip_github_push !== true
      && (!move || changedLane) && (await getWorkspaceConnection(card.workspace_id))?.auto_push_enabled)
    const assigneeId = body.assignee_user_id !== undefined ? body.assignee_user_id : body.assignee_name !== undefined && body.assignee_name !== card.assignee_name ? null : card.assignee_user_id
    const assignee = body.assignee_name !== undefined ? String(body.assignee_name ?? '').trim().slice(0, 120) || null : body.assignee_user_id === null ? null : card.assignee_name
    const now = new Date().toISOString()
    const destCol = await first('SELECT name, state_category, github_state_mapping FROM board_columns WHERE id = ?', [col])
    const destCompleted = destCol && (destCol.state_category === 'completed' || destCol.github_state_mapping === 'closed')
    const nextCompletedAt = changedLane ? (destCompleted ? (card.completed_at || now) : null) : (card.completed_at ?? null)
    let nextParentId = card.parent_card_id ?? null
    if (body.parent_card_id !== undefined) {
      if (body.parent_card_id === null || body.parent_card_id === '') {
        nextParentId = null
      }
      else {
        const pid = Number(body.parent_card_id)
        if (!Number.isSafeInteger(pid) || pid <= 0 || pid === card.id)
          return invalid('parent_card_id', 'Choose another issue as parent.')
        const parent = await findOwnedCard(user, pid)
        if (!parent || parent.workspace_id !== card.workspace_id || parent.is_archived)
          return invalid('parent_card_id', 'Active parent issue not found in workspace.')
        if (await hasParentCycle(card.id, pid))
          return invalid('parent_card_id', 'Cannot create a circular parent issue hierarchy.')
        nextParentId = pid
      }
    }
    const updated = await first(`UPDATE cards SET title = ?, description = ?, priority = ?, card_type = ?, sprint_id = ?,
      story_points = ?, due_date = ?, assignee_name = ?, assignee_user_id = ?, labels_json = ?, parent_card_id = ?, completed_at = ?, updated_at = ?,
      github_sync_status = ?, revision = revision + 1 WHERE id = ? AND revision = ? RETURNING *`, [
      typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 255) : card.title,
      body.description === undefined ? card.description : String(body.description ?? ''),
      ['urgent', 'high', 'medium', 'low'].includes(body.priority) ? body.priority : card.priority,
      body.card_type ?? card.card_type,
      body.sprint_id === undefined ? card.sprint_id : body.sprint_id || null,
      body.story_points === undefined ? card.story_points : body.story_points === '' ? null : body.story_points,
      body.due_date === undefined ? card.due_date : body.due_date || null,
      assignee, assigneeId, body.labels === undefined ? card.labels_json : JSON.stringify(body.labels),
      nextParentId, nextCompletedAt, now, push ? 'pending_push' : card.github_sync_status, card.id, card.revision,
    ])
    if (!updated)
      throw new Error('Concurrent card update')
    if (changedLane) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorName: user.name, action: 'card.moved', summary: `Moved ${card.card_key} to ${destCol?.name || 'column'}.`,
        metadata: { field: 'column_id', from: card.column_id, to: col, to_name: destCol?.name } })
    }
    if (updated.priority !== card.priority) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorName: user.name, action: 'card.priority_changed', summary: `Set priority on ${card.card_key} to ${updated.priority}.`,
        metadata: { field: 'priority', from: card.priority, to: updated.priority } })
    }
    if ((updated.assignee_name || null) !== (card.assignee_name || null)) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorName: user.name, action: 'card.assigned', summary: updated.assignee_name ? `Assigned ${card.card_key} to ${updated.assignee_name}.` : `Unassigned ${card.card_key}.`,
        metadata: { field: 'assignee', from: card.assignee_name || null, to: updated.assignee_name || null } })
    }
    if ((updated.sprint_id || null) !== (card.sprint_id || null)) {
      const sp = updated.sprint_id ? await first('SELECT name FROM sprints WHERE id = ?', [updated.sprint_id]) : null
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorName: user.name, action: 'card.sprint_changed', summary: sp?.name ? `Added ${card.card_key} to ${sp.name}.` : `Removed ${card.card_key} from cycle.`,
        metadata: { field: 'sprint_id', from: card.sprint_id || null, to: updated.sprint_id || null } })
    }
    if ((updated.due_date || null) !== (card.due_date || null)) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorName: user.name, action: 'card.due_date_changed', summary: updated.due_date ? `Set due date on ${card.card_key} to ${String(updated.due_date).slice(0, 10)}.` : `Cleared due date on ${card.card_key}.`,
        metadata: { field: 'due_date', from: card.due_date || null, to: updated.due_date || null } })
    }
    if ((updated.story_points ?? null) !== (card.story_points ?? null)) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorName: user.name, action: 'card.estimate_changed', summary: updated.story_points != null ? `Estimated ${card.card_key} at ${updated.story_points} pts.` : `Cleared estimate on ${card.card_key}.`,
        metadata: { field: 'story_points', from: card.story_points ?? null, to: updated.story_points ?? null } })
    }
    if ((updated.labels_json || '[]') !== (card.labels_json || '[]')) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorName: user.name, action: 'card.labels_changed', summary: `Updated labels on ${card.card_key}.`,
        metadata: { field: 'labels' } })
    }
    return { updated, push, changedLane, workspaceId: card.workspace_id }
  })
  if (result instanceof Response)
    return result
  let { updated } = result
  let githubError: string | null = null
  if (result.push) {
    try {
      updated = (await pushCardToGitHub(updated.id, { actorName: user.name, expectedRevision: updated.revision })).card
    }
    catch (err) {
      githubError = err instanceof Error ? err.message : 'GitHub sync failed'
      updated = await findOwnedCard(user, updated.id) ?? updated
    }
  }
  publishWorkspaceEvent({
    type: result.changedLane ? 'card.moved' : 'card.updated',
    workspaceId: result.workspaceId,
    boardId: updated.board_id,
    cardId: updated.id,
    actorUserId: user.id,
    actorName: user.name,
  })
  return jsonResponse({ card: await formatUpdatedCard(updated), githubError, pushed: result.push && !githubError })
}

route.patch('/cards/:cardId', request => editCard(request, false))
route.post('/cards/:cardId/move', request => editCard(request, true))

route.get('/cards/:cardId/activities', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)
  const url = new URL(request.url, 'http://localhost')
  const rawLimit = Number(url.searchParams.get('limit'))
  const limit = Math.max(1, Math.min(100, Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 30))
  const rawBefore = Number(url.searchParams.get('before_id'))
  const hasBefore = Number.isSafeInteger(rawBefore) && rawBefore > 0
  const activities = ((await db.unsafe(
    hasBefore
      ? 'SELECT * FROM activity_logs WHERE card_id = ? AND id < ? ORDER BY id DESC LIMIT ?'
      : 'SELECT * FROM activity_logs WHERE card_id = ? ORDER BY id DESC LIMIT ?',
    hasBefore ? [card.id, rawBefore, limit + 1] : [card.id, limit + 1],
  )) as unknown as any[]) ?? []
  const hasMore = activities.length > limit
  const page = hasMore ? activities.slice(0, limit) : activities
  const nextBeforeId = hasMore && page.length ? Number(page[page.length - 1].id) : null
  return jsonResponse({ activities: page, nextBeforeId })
})

route.post('/cards/:cardId/archive', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)
  const body = await readJsonBody(request)
  const targetArchive = body.archive === false ? false : true
  if (Boolean(card.is_archived) === targetArchive)
    return jsonResponse({ ok: true, card: await formatUpdatedCard(card) })
  const now = new Date().toISOString()
  let updated: any
  if (targetArchive) {
    updated = await first(
      'UPDATE cards SET is_archived = 1, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *',
      [now, card.id],
    )
    await compactLane(card.column_id)
  }
  else {
    const posRow = await first<{ pos: number }>(
      'SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE column_id = ? AND is_archived = 0',
      [card.column_id],
    )
    updated = await first(
      'UPDATE cards SET is_archived = 0, position = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *',
      [Number(posRow?.pos ?? 0), now, card.id],
    )
    await compactLane(card.column_id)
  }
  await recordActivity({
    workspaceId: card.workspace_id,
    boardId: card.board_id,
    cardId: card.id,
    actorName: user.name,
    action: targetArchive ? 'card.archived' : 'card.unarchived',
    summary: targetArchive ? `Archived ${card.card_key}.` : `Restored ${card.card_key} from archive.`,
  })
  publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, card: await formatUpdatedCard(updated) })
})

route.post('/cards/:cardId/unarchive', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)
  if (!card.is_archived)
    return jsonResponse({ ok: true, card: await formatUpdatedCard(card) })
  const posRow = await first<{ pos: number }>(
    'SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE column_id = ? AND is_archived = 0',
    [card.column_id],
  )
  const updated = await first(
    'UPDATE cards SET is_archived = 0, position = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *',
    [Number(posRow?.pos ?? 0), new Date().toISOString(), card.id],
  )
  await compactLane(card.column_id)
  await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
    actorName: user.name, action: 'card.unarchived', summary: `Restored ${card.card_key} from archive.` })
  publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, card: await formatUpdatedCard(updated) })
})

route.post('/cards/:cardId/push-github', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)

  const body = await readJsonBody(request)
  if (body.revision !== undefined && body.revision !== card.revision)
    return jsonResponse({ error: new PublishConflict().message, revision: card.revision }, 409)
  try {
    const result = await pushCardToGitHub(card.id, {
      expectedRevision: card.revision,
      targetRepo: body.github_repo ? String(body.github_repo).trim() : null,
      actorName: user.name,
    })
    return jsonResponse({ ok: true, action: result.action, card: await formatUpdatedCard(result.card) })
  }
  catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Failed to push card to GitHub' }, err instanceof PublishConflict ? 409 : 400)
  }
})

route.post('/cards/bulk', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const body = await readJsonBody(request)
  const rawIds = Array.isArray(body.ids) ? body.ids : (Array.isArray(body.card_ids) ? body.card_ids : [])
  const ids = [...new Set<number>(rawIds.map(Number))]
  if (!ids.length || ids.length > 100 || ids.some(id => !Number.isSafeInteger(id) || id <= 0))
    return invalid('ids', 'Select between 1 and 100 distinct cards.')
  const changedIds: number[] = []
  const skippedIds: number[] = []
  const errors: string[] = []
  const pushes: { id: number, revision: number }[] = []
  const touchedWorkspaces = new Map<number, number>()
  const connCache = new Map<number, Awaited<ReturnType<typeof getWorkspaceConnection>>>()
  const failure = await db.transaction(async () => {
    const batch = []
    for (const id of ids) {
      const card = await findOwnedCard(user, id)
      if (!card || (card.is_archived && body.archive !== false)) {
        skippedIds.push(id)
        continue
      }
      const error = await validateCardFields(card.board_id, body, card.sprint_id)
      if (error)
        return error
      batch.push(card)
    }
    const now = new Date().toISOString()
    const lanes = new Set<number>()
    const addLabels: Array<{ name: string, color: string }> = Array.isArray(body.add_labels)
      ? body.add_labels
          .filter((l: any) => typeof l?.name === 'string' && l.name.trim())
          .map((l: any) => ({ name: String(l.name).trim().slice(0, 80), color: typeof l.color === 'string' && /^#[a-f\d]{6}$/i.test(l.color) ? l.color.toLowerCase() : '#5e6ad2' }))
      : []
    const removeLabelSet = new Set<string>(
      Array.isArray(body.remove_labels) ? body.remove_labels.map((s: any) => String(s || '').trim().toLowerCase()).filter(Boolean) : [],
    )
    const destColCache = new Map<number, any>()
    for (const card of batch) {
      if (body.delete === true) {
        if (!await canManageWorkspace(user.id, card.workspace_id)) {
          skippedIds.push(card.id)
          continue
        }
        lanes.add(card.column_id)
        await deleteCardInTx(card.id)
        touchedWorkspaces.set(card.workspace_id, card.board_id)
        changedIds.push(card.id)
        continue
      }
      const col = Number(body.column_id ?? card.column_id)
      const archive = body.archive === true ? true : body.archive === false ? false : Boolean(card.is_archived)
      const moved = !archive && col !== card.column_id
      if (!connCache.has(card.workspace_id))
        connCache.set(card.workspace_id, await getWorkspaceConnection(card.workspace_id))
      const push = moved && card.github_issue_number && connCache.get(card.workspace_id)?.auto_push_enabled
      if (moved)
        await placeCard(card, col, 0)
      if (archive)
        lanes.add(card.column_id)
      if (!destColCache.has(col))
        destColCache.set(col, await first('SELECT state_category, github_state_mapping FROM board_columns WHERE id = ?', [col]))
      const destCol = destColCache.get(col)
      const destCompleted = destCol && (destCol.state_category === 'completed' || destCol.github_state_mapping === 'closed')
      const nextCompletedAt = moved ? (destCompleted ? (card.completed_at || now) : null) : (card.completed_at ?? null)
      const nextAssigneeId = body.assignee_user_id !== undefined ? body.assignee_user_id : card.assignee_user_id
      const nextAssigneeName = body.assignee_name !== undefined
        ? (String(body.assignee_name ?? '').trim().slice(0, 120) || null)
        : (body.assignee_user_id === null ? null : card.assignee_name)
      let nextLabelsJson = card.labels_json || '[]'
      if (addLabels.length || removeLabelSet.size) {
        const curLabels = safeJsonArray(card.labels_json).filter((l: any) => !removeLabelSet.has(String(l?.name || '').toLowerCase()))
        const curNames = new Set(curLabels.map((l: any) => String(l?.name || '').toLowerCase()))
        for (const al of addLabels) {
          if (!curNames.has(al.name.toLowerCase())) {
            curLabels.push(al)
            curNames.add(al.name.toLowerCase())
          }
        }
        nextLabelsJson = JSON.stringify(curLabels)
      }
      const nextDueDate = body.due_date === undefined ? card.due_date : (body.due_date || null)
      await db.unsafe(`UPDATE cards SET is_archived = ?, priority = ?, sprint_id = ?, assignee_user_id = ?, assignee_name = ?,
        due_date = ?, labels_json = ?, completed_at = ?, github_sync_status = ?,
        revision = revision + 1, updated_at = ? WHERE id = ?`, [
        archive ? 1 : 0, ['urgent', 'high', 'medium', 'low'].includes(body.priority) ? body.priority : card.priority,
        body.sprint_id === undefined ? card.sprint_id : body.sprint_id || null,
        nextAssigneeId, nextAssigneeName, nextDueDate, nextLabelsJson, nextCompletedAt,
        push ? 'pending_push' : card.github_sync_status, now, card.id,
      ])
      if (push)
        pushes.push({ id: card.id, revision: card.revision + 1 })
      touchedWorkspaces.set(card.workspace_id, card.board_id)
      changedIds.push(card.id)
    }
    for (const lane of lanes)
      await compactLane(lane)
  })
  if (failure)
    return failure
  for (const { id, revision } of pushes) {
    try {
      await pushCardToGitHub(id, { actorName: user.name, expectedRevision: revision })
    }
    catch (err) {
      errors.push(`Card ${id}: ${err instanceof Error ? err.message : 'Sync failed'}`)
    }
  }
  for (const [workspaceId, boardId] of touchedWorkspaces)
    publishWorkspaceEvent({ type: 'card.bulk', workspaceId, boardId, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, updated: changedIds.length, changedIds, skippedIds, errors } satisfies BulkResult)
})

route.delete('/cards/:cardId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)

  const res = await db.transaction(async () => {
    await deleteCardInTx(card.id)
    await compactLane(card.column_id)
    return jsonResponse({ ok: true })
  })
  publishWorkspaceEvent({ type: 'card.deleted', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return res
})

// Checklists
route.post('/cards/:cardId/checklists', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)

  const body = await readJsonBody(request)
  const title = String(body.title || '').trim().slice(0, 255)
  if (!title)
    return jsonResponse({ error: 'Checklist title is required' }, 400)

  const posRow = ((await db.unsafe('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM card_checklists WHERE card_id = ?', [card.id])) as unknown as Array<{ pos: number }>)[0]
  const now = new Date().toISOString()
  const item = await first(
    'INSERT INTO card_checklists (card_id, title, is_completed, position, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?) RETURNING *',
    [card.id, title, Number(posRow?.pos ?? 0), now, now],
  )
  publishWorkspaceEvent({ type: 'checklist.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ item: { ...item, is_completed: Boolean(item.is_completed) } }, 201)
})

route.patch('/checklists/:itemId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const itemId = Number(request.params?.itemId)
  const item = await findOwnedChecklistItem(user, itemId)
  if (!item)
    return jsonResponse({ error: 'Checklist item not found' }, 404)

  const body = await readJsonBody(request)
  const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 255) : item.title
  const completed = typeof body.is_completed === 'boolean' ? (body.is_completed ? 1 : 0) : item.is_completed
  await db.unsafe('UPDATE card_checklists SET title = ?, is_completed = ?, updated_at = ? WHERE id = ?', [title, completed, new Date().toISOString(), item.id])
  const updated = ((await db.unsafe('SELECT * FROM card_checklists WHERE id = ? LIMIT 1', [item.id])) as unknown as any[])[0]
  const card = await findOwnedCard(user, item.card_id)
  if (card)
    publishWorkspaceEvent({ type: 'checklist.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ item: { ...updated, is_completed: Boolean(updated.is_completed) } })
})

route.delete('/checklists/:itemId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const itemId = Number(request.params?.itemId)
  const item = await findOwnedChecklistItem(user, itemId)
  if (!item)
    return jsonResponse({ error: 'Checklist item not found' }, 404)
  const card = await findOwnedCard(user, item.card_id)
  await db.unsafe('DELETE FROM card_checklists WHERE id = ?', [item.id])
  if (card)
    publishWorkspaceEvent({ type: 'checklist.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true })
})

// Comments
route.get('/cards/:cardId/comments', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)
  const commentRows = ((await db.unsafe('SELECT * FROM card_comments WHERE card_id = ? ORDER BY id ASC', [card.id])) as unknown as any[]) ?? []
  const reactionMap = await hydrateCommentReactions(commentRows.map(c => Number(c.id)), user.id)
  return jsonResponse({ comments: commentRows.map(c => publicComment(c, reactionMap.get(Number(c.id)) ?? [])) })
})

route.post('/cards/:cardId/comments', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)

  const body = await readJsonBody(request)
  if (body.post_to_github !== undefined && typeof body.post_to_github !== 'boolean')
    return invalid('post_to_github', 'Choose whether to publish this comment.')
  const text = String(body.body || '').trim()
  if (!text)
    return jsonResponse({ error: 'Comment text is required' }, 400)

  const now = new Date().toISOString()
  let comment = await first(
    `INSERT INTO card_comments (card_id, user_id, author_name, author_avatar, body, posted_to_github, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?) RETURNING *`,
    [card.id, user.id, user.name, user.avatar || null, text, now, now],
  )

  let githubError: string | null = null
  if (body.post_to_github === true && card.github_issue_number) {
    try {
      comment = await pushCommentToGitHub(comment.id)
    }
    catch (err) {
      githubError = err instanceof Error ? err.message : 'Could not post comment to GitHub'
    }
  }

  const snippet = text.replace(/\s+/g, ' ').slice(0, 140)
  await recordActivity({
    workspaceId: card.workspace_id,
    boardId: card.board_id,
    cardId: card.id,
    actorName: user.name,
    action: 'comment.created',
    summary: `Commented on ${card.card_key}${comment.posted_to_github ? ' (GitHub)' : ''}: ${snippet}`,
    metadata: { comment_id: comment.id },
  })
  publishWorkspaceEvent({ type: 'comment.created', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })

  return jsonResponse({ comment: publicComment(comment), githubError }, 201)
})

route.patch('/comments/:commentId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const comment = await first('SELECT * FROM card_comments WHERE id = ?', [Number(request.params?.commentId)])
  if (!comment)
    return jsonResponse({ error: 'Comment not found' }, 404)
  const card = await findOwnedCard(user, comment.card_id)
  if (!card)
    return jsonResponse({ error: 'Comment not found' }, 404)
  const manager = await canManageWorkspace(user.id, card.workspace_id)
  if (Number(comment.user_id) !== Number(user.id) && !manager)
    return jsonResponse({ error: 'Forbidden' }, 403)
  const body = await readJsonBody(request)
  const text = String(body.body || '').trim()
  if (!text)
    return jsonResponse({ error: 'Comment text is required' }, 400)
  const now = new Date().toISOString()
  const updated = await first(
    'UPDATE card_comments SET body = ?, updated_at = ?, github_updated_at = COALESCE(github_updated_at, ?) WHERE id = ? RETURNING *',
    [text, now, now, comment.id],
  )
  publishWorkspaceEvent({ type: 'comment.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ comment: publicComment(updated) })
})

route.delete('/comments/:commentId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const comment = await first('SELECT * FROM card_comments WHERE id = ?', [Number(request.params?.commentId)])
  if (!comment)
    return jsonResponse({ error: 'Comment not found' }, 404)
  const card = await findOwnedCard(user, comment.card_id)
  if (!card)
    return jsonResponse({ error: 'Comment not found' }, 404)
  const manager = await canManageWorkspace(user.id, card.workspace_id)
  if (Number(comment.user_id) !== Number(user.id) && !manager)
    return jsonResponse({ error: 'Forbidden' }, 403)
  await db.transaction(async () => {
    if (comment.github_comment_id) {
      await db.unsafe(
        'INSERT OR IGNORE INTO github_comment_tombstones (card_id, github_comment_id) VALUES (?, ?)',
        [card.id, String(comment.github_comment_id)],
      )
    }
    await db.unsafe('DELETE FROM card_comment_reactions WHERE comment_id = ?', [comment.id])
    await db.unsafe('DELETE FROM card_comments WHERE id = ?', [comment.id])
  })
  publishWorkspaceEvent({ type: 'comment.deleted', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, deleted: true, id: comment.id })
})

route.post('/comments/:commentId/reactions', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const comment = await first('SELECT * FROM card_comments WHERE id = ?', [Number(request.params?.commentId)])
  if (!comment)
    return jsonResponse({ error: 'Comment not found' }, 404)
  const card = await findOwnedCard(user, comment.card_id)
  if (!card)
    return jsonResponse({ error: 'Comment not found' }, 404)
  const body = await readJsonBody(request)
  const emoji = String(body.emoji || '').trim().slice(0, 16)
  if (!emoji)
    return invalid('emoji', 'Choose an emoji reaction.')
  const existing = await first('SELECT id FROM card_comment_reactions WHERE comment_id = ? AND user_id = ? AND emoji = ?', [comment.id, user.id, emoji])
  if (existing) {
    await db.unsafe('DELETE FROM card_comment_reactions WHERE id = ?', [existing.id])
  }
  else {
    await db.unsafe(
      'INSERT OR IGNORE INTO card_comment_reactions (comment_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)',
      [comment.id, user.id, emoji, new Date().toISOString()],
    )
  }
  const map = await hydrateCommentReactions([comment.id], user.id)
  publishWorkspaceEvent({ type: 'comment.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, comment_id: comment.id, reactions: map.get(comment.id) ?? [] })
})

route.delete('/comments/:commentId/reactions/:emoji', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const comment = await first('SELECT * FROM card_comments WHERE id = ?', [Number(request.params?.commentId)])
  if (!comment)
    return jsonResponse({ error: 'Comment not found' }, 404)
  const card = await findOwnedCard(user, comment.card_id)
  if (!card)
    return jsonResponse({ error: 'Comment not found' }, 404)
  const emoji = decodeURIComponent(String(request.params?.emoji || '')).trim().slice(0, 16)
  await db.unsafe('DELETE FROM card_comment_reactions WHERE comment_id = ? AND user_id = ? AND emoji = ?', [comment.id, user.id, emoji])
  const map = await hydrateCommentReactions([comment.id], user.id)
  publishWorkspaceEvent({ type: 'comment.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, comment_id: comment.id, reactions: map.get(comment.id) ?? [] })
})

// Workspace Labels Catalog
route.get('/labels', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const catalog = await rows<any>('SELECT * FROM workspace_labels WHERE workspace_id = ? ORDER BY name COLLATE NOCASE ASC', [workspace.id])
  const cardRows = await rows<{ labels_json: string }>(
    'SELECT c.labels_json FROM cards c JOIN boards b ON b.id = c.board_id WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0',
    [workspace.id],
  )
  const usage = new Map<string, { name: string, color: string, count: number }>()
  for (const row of cardRows) {
    for (const l of safeJsonArray(row.labels_json)) {
      const name = String(l?.name || '').trim()
      if (!name)
        continue
      const key = name.toLowerCase()
      const cur = usage.get(key) ?? { name, color: String(l?.color || '#5e6ad2'), count: 0 }
      cur.count++
      usage.set(key, cur)
    }
  }
  const byKey = new Map<string, any>()
  for (const item of catalog) {
    const key = String(item.name).toLowerCase()
    byKey.set(key, { ...item, usage_count: usage.get(key)?.count ?? 0 })
  }
  for (const [key, info] of usage) {
    if (!byKey.has(key))
      byKey.set(key, { id: null, workspace_id: workspace.id, name: info.name, color: info.color, description: null, usage_count: info.count })
  }
  return jsonResponse({ labels: [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name)) })
})

route.post('/labels', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const body = await readJsonBody(request)
  const name = String(body.name || '').trim().slice(0, 80)
  if (!name)
    return invalid('name', 'Label name is required.')
  const color = typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color.toLowerCase() : '#5e6ad2'
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 200) || null : null
  const now = new Date().toISOString()
  const label = await first(
    `INSERT INTO workspace_labels (workspace_id, name, color, description, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(workspace_id, name) DO UPDATE SET color = excluded.color, description = excluded.description, updated_at = excluded.updated_at
     RETURNING *`,
    [workspace.id, name, color, description, now, now],
  )
  return jsonResponse({ label }, 201)
})

route.patch('/labels/:labelId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const existing = await first('SELECT * FROM workspace_labels WHERE id = ? AND workspace_id = ?', [Number(request.params?.labelId), workspace.id])
  if (!existing)
    return jsonResponse({ error: 'Label not found' }, 404)
  const body = await readJsonBody(request)
  const nextName = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : existing.name
  const nextColor = typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color.toLowerCase() : existing.color
  const nextDesc = body.description !== undefined ? (String(body.description || '').trim().slice(0, 200) || null) : existing.description
  if (nextName.toLowerCase() !== String(existing.name).toLowerCase()) {
    const dup = await first('SELECT id FROM workspace_labels WHERE workspace_id = ? AND LOWER(name) = LOWER(?) AND id != ?', [workspace.id, nextName, existing.id])
    if (dup)
      return jsonResponse({ error: `A label named "${nextName}" already exists.` }, 409)
  }
  const now = new Date().toISOString()
  const label = await db.transaction(async () => {
    const updated = await first(
      'UPDATE workspace_labels SET name = ?, color = ?, description = ?, updated_at = ? WHERE id = ? RETURNING *',
      [nextName, nextColor, nextDesc, now, existing.id],
    )
    const oldLower = String(existing.name).toLowerCase()
    const affected = await rows<{ id: number, labels_json: string }>(
      `SELECT c.id, c.labels_json FROM cards c JOIN boards b ON b.id = c.board_id
        WHERE b.workspace_id = ?
          AND EXISTS (SELECT 1 FROM json_each(c.labels_json) WHERE LOWER(json_extract(value, '$.name')) = ?)`,
      [workspace.id, oldLower],
    )
    for (const c of affected) {
      const parsed = safeJsonArray(c.labels_json)
      let changed = false
      const rewritten = parsed.map((l: any) => {
        if (String(l?.name || '').toLowerCase() === oldLower) {
          changed = true
          return { name: nextName, color: nextColor }
        }
        return l
      })
      if (changed)
        await db.unsafe('UPDATE cards SET labels_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?', [JSON.stringify(rewritten), now, c.id])
    }
    return updated
  })
  publishWorkspaceEvent({ type: 'board.updated', workspaceId: workspace.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ label })
})

route.delete('/labels/:labelId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const existing = await first('SELECT * FROM workspace_labels WHERE id = ? AND workspace_id = ?', [Number(request.params?.labelId), workspace.id])
  if (!existing)
    return jsonResponse({ error: 'Label not found' }, 404)
  await db.unsafe('DELETE FROM workspace_labels WHERE id = ?', [existing.id])
  return jsonResponse({ ok: true, id: existing.id })
})

// Reusable Board Issue Templates
route.get('/boards/:boardId/templates', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const board = await findOwnedBoard(user, Number(request.params?.boardId))
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)
  const list = await rows<any>('SELECT * FROM board_templates WHERE board_id = ? ORDER BY name COLLATE NOCASE ASC', [board.id])
  return jsonResponse({
    templates: list.map(t => ({
      ...t,
      labels: safeJsonArray(t.labels_json),
      checklist: safeJsonArray(t.checklist_json),
    })),
  })
})

route.post('/boards/:boardId/templates', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const board = await findOwnedBoard(user, Number(request.params?.boardId))
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)
  const body = await readJsonBody(request)
  const name = String(body.name || '').trim().slice(0, 120)
  if (!name)
    return invalid('name', 'Template name is required.')
  const titlePrefix = typeof body.title_prefix === 'string' ? body.title_prefix.trim().slice(0, 80) || null : null
  const description = typeof body.description === 'string' ? body.description : ''
  const defaultPriority = ['urgent', 'high', 'medium', 'low'].includes(body.default_priority) ? body.default_priority : 'medium'
  const defaultCardType = ['task', 'bug', 'feature', 'epic', 'issue'].includes(body.default_card_type) ? body.default_card_type : 'task'
  const labels = Array.isArray(body.labels) ? body.labels : []
  const checklist = Array.isArray(body.checklist) ? body.checklist.map((s: any) => String(s || '').trim()).filter(Boolean).slice(0, 25) : []
  const now = new Date().toISOString()
  const template = await first(
    `INSERT INTO board_templates (board_id, name, title_prefix, description, default_priority, default_card_type, labels_json, checklist_json, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    [board.id, name, titlePrefix, description, defaultPriority, defaultCardType, JSON.stringify(labels), JSON.stringify(checklist), user.id, now, now],
  )
  return jsonResponse({ template: { ...template, labels, checklist } }, 201)
})

route.patch('/templates/:templateId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const tpl = await first('SELECT * FROM board_templates WHERE id = ?', [Number(request.params?.templateId)])
  if (!tpl || !await findOwnedBoard(user, tpl.board_id))
    return jsonResponse({ error: 'Template not found' }, 404)
  const body = await readJsonBody(request)
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : tpl.name
  const titlePrefix = body.title_prefix === undefined ? tpl.title_prefix : (String(body.title_prefix ?? '').trim().slice(0, 80) || null)
  const description = typeof body.description === 'string' ? body.description : (tpl.description ?? '')
  const defaultPriority = ['urgent', 'high', 'medium', 'low'].includes(body.default_priority) ? body.default_priority : tpl.default_priority
  const defaultCardType = ['task', 'bug', 'feature', 'epic', 'issue'].includes(body.default_card_type) ? body.default_card_type : tpl.default_card_type
  const labels = Array.isArray(body.labels) ? body.labels : safeJsonArray(tpl.labels_json)
  const checklist = Array.isArray(body.checklist)
    ? body.checklist.map((s: any) => String(s || '').trim()).filter(Boolean).slice(0, 25)
    : safeJsonArray(tpl.checklist_json)
  const updated = await first(
    `UPDATE board_templates
        SET name = ?, title_prefix = ?, description = ?, default_priority = ?, default_card_type = ?,
            labels_json = ?, checklist_json = ?, updated_at = ?
      WHERE id = ? RETURNING *`,
    [name, titlePrefix, description, defaultPriority, defaultCardType, JSON.stringify(labels), JSON.stringify(checklist), new Date().toISOString(), tpl.id],
  )
  return jsonResponse({ template: { ...updated, labels, checklist } })
})

route.delete('/templates/:templateId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const tpl = await first('SELECT * FROM board_templates WHERE id = ?', [Number(request.params?.templateId)])
  if (!tpl || !await findOwnedBoard(user, tpl.board_id))
    return jsonResponse({ error: 'Template not found' }, 404)
  await db.unsafe('DELETE FROM board_templates WHERE id = ?', [tpl.id])
  return jsonResponse({ ok: true, id: tpl.id })
})

route.post('/comments/:commentId/push-github', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const comment = await first('SELECT * FROM card_comments WHERE id = ? AND user_id = ?', [Number(request.params.commentId), user.id])
  if (!comment || !await findOwnedCard(user, comment.card_id))
    return jsonResponse({ error: 'Comment not found' }, 404)
  try {
    return jsonResponse({ comment: publicComment(comment.posted_to_github ? comment : await pushCommentToGitHub(comment.id)) })
  }
  catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Could not post comment' }, 409)
  }
})

// Sprints
route.get('/boards/:boardId/sprints', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const board = await findOwnedBoard(user, Number(request.params?.boardId))
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)
  const sprints = ((await db.unsafe('SELECT * FROM sprints WHERE board_id = ? ORDER BY id DESC', [board.id])) as unknown as any[]) ?? []
  return jsonResponse({ sprints })
})

route.post('/boards/:boardId/sprints', createSprint)
route.patch('/sprints/:sprintId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const sprint = await first('SELECT * FROM sprints WHERE id = ?', [Number(request.params?.sprintId)])
  if (!sprint)
    return jsonResponse({ error: 'Sprint not found' }, 404)
  const board = await findOwnedBoard(user, sprint.board_id)
  if (!board)
    return jsonResponse({ error: 'Sprint not found' }, 404)
  if (sprint.status === 'completed')
    return jsonResponse({ error: 'Completed cycles are read-only.' }, 409)
  const body = await readJsonBody(request)
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : sprint.name
  const goal = body.goal === undefined ? sprint.goal : (String(body.goal ?? '').trim().slice(0, 500) || null)
  const startDate = body.start_date === undefined ? sprint.start_date : (body.start_date || null)
  const endDate = body.end_date === undefined ? sprint.end_date : (body.end_date || null)
  if (!validDate(startDate))
    return invalid('start_date', 'Enter a valid start date.')
  if (!validDate(endDate) || (startDate && endDate && endDate < startDate))
    return invalid('end_date', 'Enter an end date on or after the start date.')
  const updated = await first(
    'UPDATE sprints SET name = ?, goal = ?, start_date = ?, end_date = ?, updated_at = ? WHERE id = ? RETURNING *',
    [name, goal, startDate, endDate, new Date().toISOString(), sprint.id],
  )
  publishWorkspaceEvent({ type: 'sprint.updated', workspaceId: board.workspace_id, boardId: sprint.board_id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ sprint: updated })
})
route.get('/sprints/:sprintId/burndown', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const sprint = await first('SELECT * FROM sprints WHERE id = ?', [Number(request.params?.sprintId)])
  if (!sprint || !await findOwnedBoard(user, sprint.board_id))
    return jsonResponse({ error: 'Sprint not found' }, 404)
  const cols = ((await db.unsafe('SELECT id, state_category, github_state_mapping FROM board_columns WHERE board_id = ?', [sprint.board_id])) as unknown as any[]) ?? []
  const closedColIds = new Set(cols.filter(c => c.state_category === 'completed' || c.github_state_mapping === 'closed').map(c => Number(c.id)))
  const sprintCards = ((await db.unsafe('SELECT id, column_id, story_points, completed_at, created_at, updated_at FROM cards WHERE board_id = ? AND sprint_id = ? AND is_archived = 0', [sprint.board_id, sprint.id])) as unknown as any[]) ?? []
  const fallbackStart = new Date().toISOString().slice(0, 10)
  const rawStartStr = String(sprint.start_date || sprint.created_at || fallbackStart).slice(0, 10)
  const parsedStart = Date.parse(`${rawStartStr}T00:00:00Z`)
  const startMs = Number.isFinite(parsedStart) ? parsedStart : Date.parse(`${fallbackStart}T00:00:00Z`)
  const defaultEndMs = startMs + 13 * 86400_000
  const parsedEnd = sprint.end_date ? Date.parse(`${String(sprint.end_date).slice(0, 10)}T00:00:00Z`) : Number.NaN
  const endMs = Number.isFinite(parsedEnd) ? Math.max(startMs + 86400_000, parsedEnd) : defaultEndMs
  const totalDays = Math.max(2, Math.min(45, Math.round((endMs - startMs) / 86400_000) + 1))
  const weightOf = (c: any) => c.story_points != null && Number.isFinite(Number(c.story_points)) ? Math.max(0, Number(c.story_points)) : 1
  const totalScope = sprintCards.reduce((sum, c) => sum + weightOf(c), 0)
  const todayMs = Date.now()
  const points: Array<{ date: string, ideal: number, scope: number, completed: number | null }> = []
  for (let i = 0; i < totalDays; i++) {
    const dayMs = startMs + i * 86400_000
    const date = new Date(dayMs).toISOString().slice(0, 10)
    const ideal = Math.round((totalScope * (i / Math.max(1, totalDays - 1))) * 10) / 10
    const isFuture = dayMs > todayMs
    let done = 0
    if (!isFuture) {
      for (const c of sprintCards) {
        if (closedColIds.has(Number(c.column_id))) {
          const doneDay = String(c.completed_at || c.updated_at || c.created_at || date).slice(0, 10)
          if (doneDay <= date)
            done += weightOf(c)
        }
      }
    }
    points.push({ date, ideal, scope: totalScope, completed: isFuture ? null : done })
  }
  return jsonResponse({ sprint_id: sprint.id, total_scope: totalScope, points })
})
route.post('/sprints/:sprintId/start', request => transitionSprint(request, 'start'))
route.post('/sprints/:sprintId/complete', request => transitionSprint(request, 'complete'))
route.post('/sprints/:sprintId/sync-github', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const sprint = await first('SELECT * FROM sprints WHERE id = ?', [Number(request.params?.sprintId)])
  if (!sprint)
    return jsonResponse({ error: 'Sprint not found' }, 404)
  const board = await findOwnedBoard(user, sprint.board_id)
  if (!board)
    return jsonResponse({ error: 'Sprint not found' }, 404)
  try {
    const result = await syncSprintToGitHubMilestone(sprint.id)
    publishWorkspaceEvent({ type: 'sprint.updated', workspaceId: board.workspace_id, boardId: sprint.board_id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, ...result })
  }
  catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Could not sync milestone to GitHub.' }, 409)
  }
})
route.delete('/sprints/:sprintId', request => transitionSprint(request, 'delete'))

// Workspace-wide Global Search, Cross-Board My Issues, Inbox & Real-Time SSE
route.get('/search', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const url = new URL(request.url, 'http://localhost')
  const q = (url.searchParams.get('q') || '').trim().toLowerCase()
  const priority = (url.searchParams.get('priority') || '').trim().toLowerCase()
  const rawLimit = Number(url.searchParams.get('limit'))
  const limit = Math.max(1, Math.min(50, Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 25))
  const params: unknown[] = [workspace.id]
  let where = 'b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0 AND b.member_user_id IS NULL'
  if (q) {
    const like = `%${q}%`
    where += ' AND (LOWER(c.card_key) LIKE ? OR LOWER(c.title) LIKE ? OR LOWER(COALESCE(c.description, \'\')) LIKE ? OR LOWER(COALESCE(c.labels_json, \'\')) LIKE ?)'
    params.push(like, like, like, like)
  }
  if (['urgent', 'high', 'medium', 'low'].includes(priority)) {
    where += ' AND c.priority = ?'
    params.push(priority)
  }
  params.push(limit)
  const found = ((await db.unsafe(
    `SELECT c.*, b.name AS board_name, b.key_prefix AS board_key_prefix, col.name AS column_name, col.slug AS column_slug, col.color AS column_color
     FROM cards c
     JOIN boards b ON b.id = c.board_id
     LEFT JOIN board_columns col ON col.id = c.column_id
     WHERE ${where}
     ORDER BY c.updated_at DESC, c.id DESC
     LIMIT ?`,
    params,
  )) as unknown as any[]) ?? []
  const { checklistMap, commentMap } = await hydrateCardCounts(found.map(r => Number(r.id)))
  return jsonResponse({
    results: found.map(r => ({
      ...formatCard(r, checklistMap.get(Number(r.id)), commentMap.get(Number(r.id)) ?? 0),
      board_name: r.board_name,
      board_key_prefix: r.board_key_prefix,
      column_name: r.column_name,
      column_slug: r.column_slug,
      column_color: r.column_color,
    })),
  })
})

route.get('/me/issues', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const tab = (new URL(request.url, 'http://localhost').searchParams.get('tab') || 'assigned').toLowerCase()
  const closedSql = `(col.state_category IN ('completed', 'canceled') OR (col.state_category IS NULL AND col.github_state_mapping = 'closed'))`
  const openSql = `NOT ${closedSql}`
  let extra = `AND c.assignee_user_id = ? AND ${openSql}`
  const params: unknown[] = [workspace.id]
  if (tab === 'assigned') {
    params.push(user.id)
  }
  else if (tab === 'completed') {
    extra = `AND c.assignee_user_id = ? AND ${closedSql}`
    params.push(user.id)
  }
  else if (tab === 'unassigned') {
    extra = `AND c.assignee_user_id IS NULL AND ${openSql}`
  }
  else if (tab === 'created') {
    extra = `AND EXISTS (SELECT 1 FROM activity_logs al WHERE al.card_id = c.id AND al.action = 'card.created' AND LOWER(al.actor_name) = LOWER(?))`
    params.push(user.name || '')
  }
  else if (tab === 'activity') {
    extra = `AND (c.assignee_user_id = ? OR EXISTS (SELECT 1 FROM activity_logs al WHERE al.card_id = c.id AND LOWER(al.actor_name) = LOWER(?)))`
    params.push(user.id, user.name || '')
  }
  else {
    extra = 'AND c.assignee_user_id = ?'
    params.push(user.id)
  }
  const [found, countRow] = await Promise.all([
    db.unsafe(
      `SELECT c.*, b.name AS board_name, b.key_prefix AS board_key_prefix, col.name AS column_name, col.color AS column_color,
              col.state_category AS column_state_category, col.github_state_mapping
       FROM cards c
       JOIN boards b ON b.id = c.board_id
       LEFT JOIN board_columns col ON col.id = c.column_id
       WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0 AND b.member_user_id IS NULL ${extra}
       ORDER BY CASE c.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, c.updated_at DESC
       LIMIT 120`,
      params,
    ) as unknown as Promise<any[]>,
    first<{ assigned: number, created: number, activity: number, completed: number, unassigned: number }>(
      `SELECT
         SUM(CASE WHEN c.assignee_user_id = ? AND ${openSql} THEN 1 ELSE 0 END) AS assigned,
         SUM(CASE WHEN c.assignee_user_id = ? AND ${closedSql} THEN 1 ELSE 0 END) AS completed,
         SUM(CASE WHEN c.assignee_user_id IS NULL AND ${openSql} THEN 1 ELSE 0 END) AS unassigned,
         SUM(CASE WHEN EXISTS (SELECT 1 FROM activity_logs al WHERE al.card_id = c.id AND al.action = 'card.created' AND LOWER(al.actor_name) = LOWER(?)) THEN 1 ELSE 0 END) AS created,
         SUM(CASE WHEN c.assignee_user_id = ? OR EXISTS (SELECT 1 FROM activity_logs al WHERE al.card_id = c.id AND LOWER(al.actor_name) = LOWER(?)) THEN 1 ELSE 0 END) AS activity
       FROM cards c
       JOIN boards b ON b.id = c.board_id
       LEFT JOIN board_columns col ON col.id = c.column_id
       WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0 AND b.member_user_id IS NULL`,
      [user.id, user.id, user.name || '', user.id, user.name || '', workspace.id],
    ),
  ])
  const { checklistMap, commentMap } = await hydrateCardCounts((found ?? []).map(r => Number(r.id)))
  const hydrated = (found ?? []).map(r => ({
    ...formatCard(r, checklistMap.get(Number(r.id)), commentMap.get(Number(r.id)) ?? 0),
    board_name: r.board_name,
    board_key_prefix: r.board_key_prefix,
    column_name: r.column_name,
    column_color: r.column_color,
    column_state_category: inferStateCategory(r.column_name || '', r.github_state_mapping, r.column_state_category),
  }))
  return jsonResponse({
    tab,
    issues: hydrated,
    cards: hydrated,
    counts: {
      assigned: Number(countRow?.assigned || 0),
      created: Number(countRow?.created || 0),
      activity: Number(countRow?.activity || 0),
      completed: Number(countRow?.completed || 0),
      unassigned: Number(countRow?.unassigned || 0),
    },
  })
})

route.get('/inbox', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const url = new URL(request.url, 'http://localhost')
  const rawLimit = Number(url.searchParams.get('limit'))
  const limit = Math.max(1, Math.min(100, Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 50))
  const firstName = String(user.name || '').trim().toLowerCase().split(/\s+/)[0] || ''
  const emailHandle = String(user.email || '').trim().toLowerCase().split('@')[0] || ''
  const mentionA = firstName ? `%@${firstName}%` : '%@__never__%'
  const mentionB = emailHandle ? `%@${emailHandle}%` : '%@__never__%'
  const rawItems = ((await db.unsafe(
    `SELECT a.*, c.card_key, c.title AS card_title, c.board_id AS card_board_id, c.priority AS card_priority,
            c.assignee_user_id AS card_assignee_user_id, b.name AS board_name, b.color AS board_color
     FROM activity_logs a
     LEFT JOIN cards c ON c.id = a.card_id
     LEFT JOIN boards b ON b.id = COALESCE(c.board_id, a.board_id)
     WHERE a.workspace_id = ?
       AND LOWER(COALESCE(a.actor_name, '')) != LOWER(?)
       AND (
         c.assignee_user_id = ?
         OR LOWER(a.summary) LIKE ?
         OR LOWER(a.summary) LIKE ?
         OR a.action = 'github.pr_linked'
       )
     ORDER BY a.id DESC
     LIMIT ?`,
    [workspace.id, user.name || '', user.id, mentionA, mentionB, limit],
  )) as unknown as any[]) ?? []

  const items = rawItems.map((item) => {
    const summaryLower = String(item.summary || '').toLowerCase()
    const isMention = (firstName && summaryLower.includes(`@${firstName}`))
      || (emailHandle && summaryLower.includes(`@${emailHandle}`))
    const reason: 'mention' | 'assigned' | 'comment' | 'activity' = isMention
      ? 'mention'
      : item.action === 'card.assigned' || Number(item.card_assignee_user_id) === Number(user.id)
        ? 'assigned'
        : String(item.action || '').startsWith('comment.')
          ? 'comment'
          : 'activity'
    return {
      ...item,
      board_id: item.card_board_id ?? item.board_id,
      reason,
      unread: true,
    }
  })

  return jsonResponse({
    items,
    unreadCount: items.length,
    lastSeenAt: null,
  })
})

route.get('/events/stream', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const encoder = new TextEncoder()
  let cleanup: (() => void) | null = null
  const stream = new ReadableStream({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk))
        }
        catch {
          cleanup?.()
        }
      }
      send(`event: connected\ndata: ${JSON.stringify({ workspaceId: workspace.id, userId: user.id })}\n\n`)
      const unsub = subscribeWorkspaceEvents(workspace.id, (evt) => {
        send(`id: ${evt.id}\nevent: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`)
      })
      const ping = setInterval(() => send(': ping\n\n'), 25_000)
      cleanup = () => {
        clearInterval(ping)
        unsub()
      }
      if (request?.signal) {
        request.signal.addEventListener('abort', () => {
          cleanup?.()
          try { controller.close() } catch {}
        })
      }
    },
    cancel() {
      cleanup?.()
    },
  })
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
    },
  })
})

// GitHub Integration
route.get('/github/status', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const manager = await canManageWorkspace(user.id, workspace.id)
  const conn = await getWorkspaceConnection(workspace.id)
  if (!conn)
    return jsonResponse({ connected: false, has_env_token: Boolean(manager && process.env.GITHUB_TOKEN && process.env.PROJECTSHQ_GITHUB_WORKSPACE === workspace.slug), repos: [] })

  const repos = ((await db.unsafe(
    'SELECT * FROM github_repos WHERE connection_id = ? ORDER BY sync_enabled DESC, open_issues_count DESC, full_name ASC',
    [conn.id],
  )) as unknown as any[]) ?? []

  return jsonResponse({
    connected: true,
    id: conn.id,
    account_login: conn.account_login,
    account_avatar: conn.account_avatar,
    token_preview: manager ? maskSecret(decryptSecret(conn.access_token)) : undefined,
    token_scopes: conn.token_scopes,
    watched_orgs: safeJsonArray(conn.watched_orgs_json),
    auto_sync_enabled: Boolean(conn.auto_sync_enabled),
    auto_push_enabled: Boolean(conn.auto_push_enabled),
    sync_interval_minutes: conn.sync_interval_minutes,
    webhook_configured: Boolean(conn.webhook_secret),
    sync_prs: Boolean(conn.sync_prs),
    last_synced_at: conn.last_synced_at,
    last_sync_status: conn.last_sync_status,
    last_sync_summary: conn.last_sync_summary,
    has_env_token: Boolean(manager && process.env.GITHUB_TOKEN && process.env.PROJECTSHQ_GITHUB_WORKSPACE === workspace.slug),
    repos: repos.map(publicRepo),
  })
})

route.post('/github/connect', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  if (!await canManageWorkspace(user.id, workspace.id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const body = await readJsonBody(request)
  if (body.use_env_token && process.env.PROJECTSHQ_GITHUB_WORKSPACE !== workspace.slug)
    return jsonResponse({ error: 'No server token configured for this workspace.' }, 403)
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
      repos: result.repos.map(publicRepo),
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
  if (!await canManageWorkspace(user.id, workspace.id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const conn = await getWorkspaceConnection(workspace.id)
  if (!conn)
    return jsonResponse({ error: 'GitHub not connected' }, 404)

  const body = await readJsonBody(request)
  const interval = body.sync_interval_minutes
  if (interval !== undefined && (!Number.isInteger(interval) || interval < 1 || interval > 1440))
    return invalid('sync_interval_minutes', 'Use a sync interval between 1 and 1440 minutes.')
  for (const key of ['auto_sync_enabled', 'auto_push_enabled', 'sync_prs']) {
    if (body[key] !== undefined && typeof body[key] !== 'boolean')
      return invalid(key, 'Supply a boolean setting.')
  }
  if (body.watched_orgs !== undefined && !Array.isArray(body.watched_orgs))
    return invalid('watched_orgs', 'Supply a list of organizations.')
  const secret = String(body.webhook_secret ?? '').trim()
  const flag = (value?: boolean) => value === undefined ? null : Number(value)
  // Merge only the submitted settings, including when two controls save concurrently.
  await db.transaction(async () => {
    if (body.sync_prs !== undefined) {
      await db.unsafe(`UPDATE github_repos SET etag = NULL WHERE connection_id = ?
        AND EXISTS (SELECT 1 FROM github_connections WHERE id = ? AND sync_prs IS NOT ?)`,
      [conn.id, conn.id, flag(body.sync_prs)])
    }
    await db.unsafe(
      `UPDATE github_connections SET auto_sync_enabled = COALESCE(?, auto_sync_enabled),
        auto_push_enabled = COALESCE(?, auto_push_enabled), sync_prs = COALESCE(?, sync_prs),
        watched_orgs_json = COALESCE(?, watched_orgs_json), sync_interval_minutes = COALESCE(?, sync_interval_minutes),
        webhook_secret = CASE WHEN ? THEN ? ELSE webhook_secret END, updated_at = ? WHERE id = ?`,
      [flag(body.auto_sync_enabled), flag(body.auto_push_enabled), flag(body.sync_prs),
        body.watched_orgs ? JSON.stringify(body.watched_orgs.map(String).filter(Boolean)) : null,
        interval ?? null, Number(body.webhook_secret !== undefined), secret ? encryptSecret(secret) : null,
        new Date().toISOString(), conn.id],
    )
  })
  return jsonResponse({ ok: true })
})

route.delete('/github/disconnect', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  if (!await canManageWorkspace(user.id, workspace.id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const conn = await getWorkspaceConnection(workspace.id)
  if (!conn)
    return jsonResponse({ ok: true })
  await db.transaction(async () => {
    await db.unsafe('DELETE FROM github_repos WHERE connection_id = ?', [conn.id])
    await db.unsafe('DELETE FROM github_connections WHERE id = ?', [conn.id])
  })
  return jsonResponse({ ok: true })
})

route.post('/github/discover', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  if (!await canManageWorkspace(user.id, workspace.id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const conn = await getWorkspaceConnection(workspace.id)
  if (!conn)
    return jsonResponse({ error: 'Connect a GitHub account first' }, 400)
  try {
    const repos = await discoverRepositories(conn.id)
    return jsonResponse({ ok: true, repos: repos.map(publicRepo) })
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
  if (!await canManageWorkspace(user.id, workspace.id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const conn = await getWorkspaceConnection(workspace.id)
  if (!conn)
    return jsonResponse({ error: 'GitHub not connected' }, 404)

  const repoId = Number(request.params?.repoId)
  const repo = ((await db.unsafe('SELECT * FROM github_repos WHERE id = ? AND connection_id = ? LIMIT 1', [repoId, conn.id])) as unknown as any[])[0]
  if (!repo)
    return jsonResponse({ error: 'Repository not found' }, 404)

  const body = await readJsonBody(request)
  const syncEnabled = typeof body.sync_enabled === 'boolean' ? Number(body.sync_enabled) : null
  const autoCreateBoard = typeof body.auto_create_board === 'boolean' ? (body.auto_create_board ? 1 : 0) : repo.auto_create_board
  const modeChanged = autoCreateBoard !== repo.auto_create_board
  const boardId = body.board_id != null && body.board_id !== '' ? Number(body.board_id) : null
  if (boardId != null && (!Number.isSafeInteger(boardId) || !await first('SELECT id FROM boards WHERE id = ? AND workspace_id = ? AND is_archived = 0', [boardId, workspace.id])))
    return invalid('board_id', 'Choose a board in this workspace.')
  if (syncEnabled && repo.is_archived)
    return invalid('sync_enabled', 'Archived repositories cannot be enabled.')
  if (modeChanged || body.board_id !== undefined) {
    try {
      await remapRepository(conn.id, repoId, boardId, Boolean(autoCreateBoard))
    }
    catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : 'Unable to remap repository' }, 409)
    }
  }
  const updated = await first(`UPDATE github_repos SET sync_enabled = COALESCE(?, sync_enabled), updated_at = ?
    WHERE id = ? AND connection_id = ? AND (is_archived = 0 OR ? IS NOT 1) RETURNING *`,
  [syncEnabled, new Date().toISOString(), repo.id, conn.id, syncEnabled])
  if (!updated)
    return jsonResponse({ error: 'Repository changed. Refresh and try again.' }, 409)
  return jsonResponse({ repo: publicRepo(updated) })
})

route.post('/github/sync', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  if (!await canManageWorkspace(user.id, workspace.id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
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

// Verify the exact delivered bytes, then restrict fan-out to matching connections.
route.post('/webhooks/github', async (request) => {
  const signature = request.headers.get('x-hub-signature-256')
  if (!signature)
    return jsonResponse({ error: 'Signature required.' }, 401)
  const bytes = new Uint8Array(await request.arrayBuffer())
  let payload: Record<string, any>
  try {
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  }
  catch {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400)
  }
  const repoId = String(payload?.repository?.id || '')
  const fullName = String(payload?.repository?.full_name || '')
  const connections = await rows<{ id: number, webhook_secret: string | null }>(`SELECT DISTINCT c.id, c.webhook_secret
    FROM github_connections c JOIN github_repos r ON r.connection_id = c.id
    WHERE r.sync_enabled = 1 AND r.is_archived = 0 AND
      (r.github_repo_id = ? OR (? = '' AND r.full_name = ? COLLATE NOCASE))`, [repoId, repoId, fullName])
  const ids = connections.filter((conn) => {
    const secret = conn.webhook_secret ? decryptSecret(conn.webhook_secret)
      : connections.length === 1 ? process.env.GITHUB_WEBHOOK_SECRET || '' : ''
    return verifyGitHubWebhookSignature(secret, bytes, signature)
  }).map(c => c.id)
  if (!ids.length)
    return jsonResponse({ error: 'No matching signature.' }, 401)
  const eventName = request.headers.get('x-github-event') || ''
  if (eventName === 'ping')
    return jsonResponse({ ok: true, event: 'ping' })
  const result = await processGitHubWebhook(eventName, payload, ids)
  return jsonResponse({ ok: true, ...result })
}).parseBody(false).maxBodySize(2 * 1024 * 1024).skipCsrf().rateLimit(120, 'minute')
