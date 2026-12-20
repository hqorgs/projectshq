import { createHash } from 'node:crypto'
import { createToken } from '@stacksjs/auth'
import { createSprint, transitionSprint } from '../app/Support/sprints'
import {
  acquireUserStreamSlot,
  getWorkspaceEventsSince,
  hasStreamEpochGap,
  publishWorkspaceEvent,
  registerStreamCloser,
  releaseUserStreamSlot,
  setWorkspaceWebhookFanout,
  subscribeWorkspaceEvents,
} from '../app/Support/events'
import pkg from '../package.json'
import { deliverWebhookOnce, dispatchWorkspaceWebhooks, MAX_WORKSPACE_WEBHOOKS, sanitizeWebhookEvents, validateWebhookUrl } from '../app/Support/webhooks'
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
  pushCommentEditToGitHub,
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
  hasWorkspaceAccess,
  inferStateCategory,
  jsonResponse,
  readJsonBody,
  recordActivity,
  resolveCompletedAt,
  resolveUserTeamContext,
  slugify,
  STATE_CATEGORIES,
} from '../app/Support/access'
import { assertGitHubKey, decryptSecret, encryptSecret, maskSecret } from '../app/Support/crypto'

if (process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production')
  assertGitHubKey()

setWorkspaceWebhookFanout(dispatchWorkspaceWebhooks)

function parseCsvRows(text: string): string[][] {
  const result: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      }
      else if (ch === '"') {
        inQuotes = false
      }
      else {
        field += ch
      }
    }
    else if (ch === '"') {
      inQuotes = true
    }
    else if (ch === ',') {
      row.push(field)
      field = ''
    }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n')
        i++
      row.push(field)
      if (row.some(cell => cell.trim() !== ''))
        result.push(row)
      row = []
      field = ''
    }
    else {
      field += ch
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    if (row.some(cell => cell.trim() !== ''))
      result.push(row)
  }
  return result
}

const MAX_TEXT_FIELD = 65_536
const MAX_JSON_FIELD = 16_384

function sanitizeLabelList(raw: unknown): Array<{ name: string, color: string }> {
  if (!Array.isArray(raw))
    return []
  const seen = new Set<string>()
  const out: Array<{ name: string, color: string }> = []
  for (const item of raw) {
    if (out.length >= 20)
      break
    const name = typeof item === 'string' ? item.trim().slice(0, 80) : String(item?.name || '').trim().slice(0, 80)
    if (!name || seen.has(name.toLowerCase()))
      continue
    seen.add(name.toLowerCase())
    const rawColor = typeof item === 'string' ? '' : String(item?.color || '').trim()
    const color = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor.toLowerCase() : '#5e6ad2'
    out.push({ name, color })
  }
  return out
}

function safeDownloadSlug(slug: unknown, fallback = 'board'): string {
  const cleaned = String(slug || '').toLowerCase().replace(/[^a-z0-9._-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
  return cleaned || fallback
}

function csvCell(val: unknown): string {
  let str = String(val ?? '')
  if (/^[\s\t\r]*[=+\-@]/.test(str))
    str = `'${str}`
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
}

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
  try {
    await db.unsafe('DELETE FROM inbox_item_states WHERE activity_log_id IN (SELECT id FROM activity_logs WHERE card_id = ?)', [cardId])
  }
  catch {}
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

// Health & version checks
route.get('/health', async (request: any) => {
  const deep = ['1', 'true'].includes(new URL(request.url, 'http://localhost').searchParams.get('deep') || '')
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  try {
    await db.unsafe('SELECT 1 AS ok')
  }
  catch {
    return new Response(JSON.stringify({ ok: false, error: 'db_unavailable' }), { status: 503, headers })
  }
  if (deep) {
    try {
      await db.unsafe('SELECT COUNT(*) AS n FROM cards_fts')
    }
    catch {
      return new Response(JSON.stringify({ ok: false, error: 'fts_unavailable' }), { status: 503, headers })
    }
    const isProd = process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production'
    if (isProd && !(process.env.APP_KEY || '').trim())
      return new Response(JSON.stringify({ ok: false, error: 'app_key_missing' }), { status: 503, headers })
  }
  return new Response(JSON.stringify({
    ok: true,
    service: 'projectshq',
    database: 'sqlite',
    deep,
    timestamp: new Date().toISOString(),
  }), { status: 200, headers })
})

route.get('/version', () => new Response(JSON.stringify({
  name: 'projectshq',
  version: String(pkg.version || '1.0.0'),
  releaseSha: process.env.RELEASE_SHA || process.env.GITHUB_SHA || null,
  environment: process.env.APP_ENV || process.env.NODE_ENV || 'local',
  minDesktopVersion: '1.0.0',
}), {
  status: 200,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
}))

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
      actorUserId: user.id,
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

  const txResult = await db.transaction(async () => {
    if (body.github_repo_full_name && !await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
      return { response: jsonResponse({ error: 'Workspace administrator access required.' }, 403), boardId: null as number | null }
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
  const icon = typeof body.icon === 'string' && body.icon.trim().startsWith('i-') ? body.icon.trim().slice(0, 80) : board.icon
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
  if (!board || !await canManageWorkspace(user.id, board.workspace_id, user.selectedTeamId))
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
    const siblings = ((await db.unsafe('SELECT id, state_category, github_state_mapping FROM board_columns WHERE board_id = ? AND id != ? ORDER BY position ASC', [col.board_id, col.id])) as unknown as Array<{ id: number, state_category?: string | null, github_state_mapping?: string | null }>) ?? []
    const fallbackSibling = siblings[0]
    if (!fallbackSibling)
      return jsonResponse({ error: 'A board must keep at least one column' }, 400)

    const now = new Date().toISOString()
    const destCompleted = Boolean(resolveCompletedAt(fallbackSibling, null, now))
    if (destCompleted) {
      await db.unsafe('UPDATE cards SET column_id = ?, completed_at = COALESCE(completed_at, ?), revision = revision + 1, updated_at = ? WHERE column_id = ?', [fallbackSibling.id, now, now, col.id])
    }
    else {
      await db.unsafe('UPDATE cards SET column_id = ?, completed_at = NULL, revision = revision + 1, updated_at = ? WHERE column_id = ?', [fallbackSibling.id, now, col.id])
    }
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
    const description = (typeof body.description === 'string' && body.description.trim()
      ? body.description
      : (typeof body.description === 'string' && !tpl ? body.description : String(tpl?.description ?? ''))).slice(0, MAX_TEXT_FIELD)
    const sprintId = body.sprint_id ? Number(body.sprint_id) : null
    const storyPoints = body.story_points !== undefined && body.story_points !== null && body.story_points !== '' ? Math.max(0, Number(body.story_points)) : null
    const dueDate = typeof body.due_date === 'string' && body.due_date.trim() ? body.due_date.trim().slice(0, 40) : null
    const assignee = typeof body.assignee_name === 'string' && body.assignee_name.trim() ? body.assignee_name.trim().slice(0, 120) : null
    const now = new Date().toISOString()
    const targetCol = columns.find(c => Number(c.id) === columnId)
    const initialCompletedAt = resolveCompletedAt(targetCol, null, now)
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
      actorUserId: user.id,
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
  // Canonicalize directional & symmetric relations and prevent cycles / duplicate loops.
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
  if (storedType === 'blocks' || storedType === 'duplicate_of') {
    const reverse = await first(
      'SELECT id FROM card_relations WHERE source_card_id = ? AND target_card_id = ? AND relation_type = ? LIMIT 1',
      [destId, sourceId, storedType],
    )
    if (reverse)
      return jsonResponse({ error: storedType === 'blocks' ? 'Circular blocking relation is not allowed.' : 'Inverse duplicate relation already exists.' }, 409)
  }
  const existing = await first(
    'SELECT id FROM card_relations WHERE source_card_id = ? AND target_card_id = ? AND relation_type = ? LIMIT 1',
    [sourceId, destId, storedType],
  )
  if (existing)
    return jsonResponse({ relations: await hydrateCardRelations(card.id), duplicate: true }, 200)
  await db.unsafe(
    `INSERT INTO card_relations (source_card_id, target_card_id, relation_type, created_by, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [sourceId, destId, storedType, user.id, now],
  )
  await recordActivity({
    workspaceId: card.workspace_id,
    boardId: card.board_id,
    cardId: card.id,
    actorUserId: user.id,
    actorName: user.name,
    action: 'card.relation_added',
    summary: `Linked ${card.card_key} (${relationType.replace('_', ' ')}) ${target.card_key}.`,
    metadata: { target_card_id: target.id, relation_type: relationType },
  })
  publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ relations: await hydrateCardRelations(card.id) }, 201)
}).rateLimit(60, 'minute')

route.delete('/cards/:cardId/relations/:relationId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)
  const relId = Number(request.params?.relationId)
  if (!Number.isSafeInteger(relId) || relId <= 0)
    return jsonResponse({ error: 'Relation not found' }, 404)
  const existing = await first(
    'SELECT id, relation_type FROM card_relations WHERE id = ? AND (source_card_id = ? OR target_card_id = ?) LIMIT 1',
    [relId, card.id, card.id],
  )
  if (!existing)
    return jsonResponse({ error: 'Relation not found' }, 404)
  await db.unsafe(
    'DELETE FROM card_relations WHERE id = ? AND (source_card_id = ? OR target_card_id = ?)',
    [relId, card.id, card.id],
  )
  await recordActivity({
    workspaceId: card.workspace_id,
    boardId: card.board_id,
    cardId: card.id,
    actorUserId: user.id,
    actorName: user.name,
    action: 'card.relation_removed',
    summary: `Removed ${String(existing.relation_type || 'issue').replace('_', ' ')} relation on ${card.card_key}.`,
  })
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
    const nextCompletedAt = changedLane ? resolveCompletedAt(destCol, card.completed_at, now) : (card.completed_at ?? null)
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
      body.description === undefined ? card.description : String(body.description ?? '').slice(0, MAX_TEXT_FIELD),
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
        actorUserId: user.id, actorName: user.name, action: 'card.moved', summary: `Moved ${card.card_key} to ${destCol?.name || 'column'}.`,
        metadata: { field: 'column_id', from: card.column_id, to: col, to_name: destCol?.name } })
    }
    if (updated.priority !== card.priority) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorUserId: user.id, actorName: user.name, action: 'card.priority_changed', summary: `Set priority on ${card.card_key} to ${updated.priority}.`,
        metadata: { field: 'priority', from: card.priority, to: updated.priority } })
    }
    if ((updated.assignee_name || null) !== (card.assignee_name || null)) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorUserId: user.id, actorName: user.name, action: 'card.assigned', summary: updated.assignee_name ? `Assigned ${card.card_key} to ${updated.assignee_name}.` : `Unassigned ${card.card_key}.`,
        metadata: { field: 'assignee', from: card.assignee_name || null, to: updated.assignee_name || null } })
    }
    if ((updated.sprint_id || null) !== (card.sprint_id || null)) {
      const sp = updated.sprint_id ? await first('SELECT name FROM sprints WHERE id = ?', [updated.sprint_id]) : null
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorUserId: user.id, actorName: user.name, action: 'card.sprint_changed', summary: sp?.name ? `Added ${card.card_key} to ${sp.name}.` : `Removed ${card.card_key} from cycle.`,
        metadata: { field: 'sprint_id', from: card.sprint_id || null, to: updated.sprint_id || null } })
    }
    if ((updated.due_date || null) !== (card.due_date || null)) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorUserId: user.id, actorName: user.name, action: 'card.due_date_changed', summary: updated.due_date ? `Set due date on ${card.card_key} to ${String(updated.due_date).slice(0, 10)}.` : `Cleared due date on ${card.card_key}.`,
        metadata: { field: 'due_date', from: card.due_date || null, to: updated.due_date || null } })
    }
    if ((updated.story_points ?? null) !== (card.story_points ?? null)) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorUserId: user.id, actorName: user.name, action: 'card.estimate_changed', summary: updated.story_points != null ? `Estimated ${card.card_key} at ${updated.story_points} pts.` : `Cleared estimate on ${card.card_key}.`,
        metadata: { field: 'story_points', from: card.story_points ?? null, to: updated.story_points ?? null } })
    }
    if ((updated.labels_json || '[]') !== (card.labels_json || '[]')) {
      await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
        actorUserId: user.id, actorName: user.name, action: 'card.labels_changed', summary: `Updated labels on ${card.card_key}.`,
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
  const updated = await db.transaction(async () => {
    let row: any
    if (targetArchive) {
      row = await first(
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
      row = await first(
        'UPDATE cards SET is_archived = 0, position = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *',
        [Number(posRow?.pos ?? 0), now, card.id],
      )
      await compactLane(card.column_id)
    }
    await recordActivity({
      workspaceId: card.workspace_id,
      boardId: card.board_id,
      cardId: card.id,
      actorUserId: user.id,
      actorName: user.name,
      action: targetArchive ? 'card.archived' : 'card.unarchived',
      summary: targetArchive ? `Archived ${card.card_key}.` : `Restored ${card.card_key} from archive.`,
    })
    return row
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
  const updated = await db.transaction(async () => {
    const posRow = await first<{ pos: number }>(
      'SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE column_id = ? AND is_archived = 0',
      [card.column_id],
    )
    const row = await first(
      'UPDATE cards SET is_archived = 0, position = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *',
      [Number(posRow?.pos ?? 0), new Date().toISOString(), card.id],
    )
    await compactLane(card.column_id)
    await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id,
      actorUserId: user.id, actorName: user.name, action: 'card.unarchived', summary: `Restored ${card.card_key} from archive.` })
    return row
  })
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
    const selectedTeam = user.selectedTeamId ?? null
    const prefetched = await rows<any>(
      `SELECT c.*, b.workspace_id, w.owner_id, w.team_id
         FROM cards c
         JOIN boards b ON b.id = c.board_id AND b.is_archived = 0
         JOIN workspaces w ON w.id = b.workspace_id
        WHERE c.id IN (SELECT value FROM json_each(?))
          AND (
            (w.team_id IS NULL AND w.owner_id = ?)
            OR EXISTS (
              SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id
              WHERE tm.team_id = w.team_id AND tm.user_id = ?
                AND tm.status = 'active' AND t.status = 'active'
            )
          )
          AND (? IS NULL OR w.team_id = ?)`,
      [JSON.stringify(ids), user.id, user.id, selectedTeam, selectedTeam],
    )
    const cardById = new Map<number, any>(prefetched.map(c => [Number(c.id), c]))
    const batch = []
    for (const id of ids) {
      const card = cardById.get(id)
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
    const nextLanePos = new Map<number, number>()
    const addLabels = sanitizeLabelList(body.add_labels)
    const removeLabelSet = new Set<string>(
      Array.isArray(body.remove_labels) ? body.remove_labels.map((s: any) => String(s || '').trim().toLowerCase()).filter(Boolean) : [],
    )
    const destColCache = new Map<number, any>()
    for (const card of batch) {
      if (body.delete === true) {
        if (!await canManageWorkspace(user.id, card.workspace_id, user.selectedTeamId)) {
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
      let nextPos = card.position
      if (moved) {
        if (!nextLanePos.has(col)) {
          const maxRow = await first<{ pos: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE column_id = ? AND is_archived = 0', [col])
          nextLanePos.set(col, Number(maxRow?.pos ?? 0))
        }
        nextPos = nextLanePos.get(col)!
        nextLanePos.set(col, nextPos + 1)
        lanes.add(card.column_id)
        lanes.add(col)
      }
      if (archive)
        lanes.add(card.column_id)
      if (!destColCache.has(col))
        destColCache.set(col, await first('SELECT state_category, github_state_mapping FROM board_columns WHERE id = ?', [col]))
      const destCol = destColCache.get(col)
      const nextCompletedAt = moved ? resolveCompletedAt(destCol, card.completed_at, now) : (card.completed_at ?? null)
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
      await db.unsafe(`UPDATE cards SET column_id = ?, position = ?, is_archived = ?, priority = ?, sprint_id = ?, assignee_user_id = ?, assignee_name = ?,
        due_date = ?, labels_json = ?, completed_at = ?, github_sync_status = ?,
        revision = revision + 1, updated_at = ? WHERE id = ?`, [
        col, nextPos, archive ? 1 : 0, ['urgent', 'high', 'medium', 'low'].includes(body.priority) ? body.priority : card.priority,
        body.sprint_id === undefined ? card.sprint_id : body.sprint_id || null,
        nextAssigneeId, nextAssigneeName, nextDueDate, nextLabelsJson, nextCompletedAt,
        push ? 'pending_push' : card.github_sync_status, now, card.id,
      ])
      if (push)
        pushes.push({ id: card.id, revision: card.revision + 1 })
      if (body.assignee_user_id !== undefined && body.assignee_user_id !== card.assignee_user_id) {
        await recordActivity({
          workspaceId: card.workspace_id,
          boardId: card.board_id,
          cardId: card.id,
          actorUserId: user.id,
          actorName: user.name,
          action: 'card.assigned',
          summary: nextAssigneeName ? `Assigned ${card.card_key} to ${nextAssigneeName}` : `Unassigned ${card.card_key}`,
        })
      }
      touchedWorkspaces.set(card.workspace_id, card.board_id)
      changedIds.push(card.id)
    }
    for (const lane of lanes)
      await compactLane(lane)
    if (changedIds.length > 0) {
      for (const [workspaceId, boardId] of touchedWorkspaces) {
        await recordActivity({
          workspaceId,
          boardId,
          actorUserId: user.id,
          actorName: user.name,
          action: 'card.bulk_updated',
          summary: `Bulk updated ${changedIds.length} issue${changedIds.length === 1 ? '' : 's'}`,
        })
      }
    }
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
}).rateLimit(60, 'minute').maxBodySize(256 * 1024)

route.post('/cards/:cardId/clone', async (request: any) => {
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
    const maxRow = await first<{ pos: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE column_id = ? AND is_archived = 0', [source.column_id])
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
}).rateLimit(60, 'minute')

route.delete('/cards/:cardId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card)
    return jsonResponse({ error: 'Card not found' }, 404)
  if (!await canManageWorkspace(user.id, card.workspace_id, user.selectedTeamId))
    return jsonResponse({ error: 'Workspace administrator access required to permanently delete issues.' }, 403)

  const res = await db.transaction(async () => {
    await recordActivity({
      workspaceId: card.workspace_id,
      boardId: card.board_id,
      cardId: null,
      actorUserId: user.id,
      actorName: user.name,
      action: 'card.deleted',
      summary: `Deleted ${card.card_key}: ${card.title}`,
    })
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
  const text = String(body.body || '').trim().slice(0, MAX_TEXT_FIELD)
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
    actorUserId: user.id,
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
  const text = String(body.body || '').trim().slice(0, MAX_TEXT_FIELD)
  if (!text)
    return jsonResponse({ error: 'Comment text is required' }, 400)
  const now = new Date().toISOString()
  const updated = await first(
    'UPDATE card_comments SET body = ?, updated_at = ?, github_updated_at = COALESCE(github_updated_at, ?) WHERE id = ? RETURNING *',
    [text, now, now, comment.id],
  )
  let finalComment = updated
  let githubError: string | null = null
  if (comment.posted_to_github && comment.github_comment_id) {
    try {
      finalComment = await pushCommentEditToGitHub(comment.id)
    }
    catch (err) {
      githubError = err instanceof Error ? err.message : 'Could not update GitHub comment'
    }
  }
  publishWorkspaceEvent({ type: 'comment.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ comment: publicComment(finalComment), ...(githubError ? { githubError } : {}) })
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
    await recordActivity({
      workspaceId: card.workspace_id,
      boardId: card.board_id,
      cardId: card.id,
      actorUserId: user.id,
      actorName: user.name,
      action: 'comment.deleted',
      summary: `Deleted a comment on ${card.card_key}`,
    })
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
  const description = typeof body.description === 'string' ? body.description.slice(0, MAX_TEXT_FIELD) : ''
  const defaultPriority = ['urgent', 'high', 'medium', 'low'].includes(body.default_priority) ? body.default_priority : 'medium'
  const defaultCardType = ['task', 'bug', 'feature', 'epic', 'issue'].includes(body.default_card_type) ? body.default_card_type : 'task'
  const labels = sanitizeLabelList(body.labels)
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
  const description = typeof body.description === 'string' ? body.description.slice(0, MAX_TEXT_FIELD) : (tpl.description ?? '')
  const defaultPriority = ['urgent', 'high', 'medium', 'low'].includes(body.default_priority) ? body.default_priority : tpl.default_priority
  const defaultCardType = ['task', 'bug', 'feature', 'epic', 'issue'].includes(body.default_card_type) ? body.default_card_type : tpl.default_card_type
  const labels = Array.isArray(body.labels) ? sanitizeLabelList(body.labels) : safeJsonArray(tpl.labels_json)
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

route.get('/boards/:boardId/sprints/velocity', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const board = await findOwnedBoard(user, Number(request.params?.boardId))
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)
  const completed = await rows<any>(
    `SELECT id, name, start_date, end_date, committed_cards, delivered_cards, carried_cards,
            committed_points, delivered_points, carried_points
       FROM sprints
      WHERE board_id = ? AND status = 'completed'
      ORDER BY id DESC
      LIMIT 10`,
    [board.id],
  )
  const ordered = [...completed].reverse()
  const avgPoints = ordered.length
    ? Math.round((ordered.reduce((s, r) => s + Number(r.delivered_points || 0), 0) / ordered.length) * 10) / 10
    : 0
  const avgCards = ordered.length
    ? Math.round((ordered.reduce((s, r) => s + Number(r.delivered_cards || 0), 0) / ordered.length) * 10) / 10
    : 0
  return jsonResponse({
    board_id: board.id,
    cycles: ordered,
    average_delivered_points: avgPoints,
    average_delivered_cards: avgCards,
  })
})

route.get('/sprints/:sprintId/insights', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const sprint = await first('SELECT * FROM sprints WHERE id = ?', [Number(request.params?.sprintId)])
  if (!sprint || !await findOwnedBoard(user, sprint.board_id))
    return jsonResponse({ error: 'Sprint not found' }, 404)
  const sprintCards = await rows<any>(
    `SELECT c.id, c.story_points, c.assignee_user_id, c.created_at, c.completed_at,
            col.state_category, col.github_state_mapping
       FROM cards c
       JOIN board_columns col ON col.id = c.column_id
      WHERE c.board_id = ? AND c.sprint_id = ? AND c.is_archived = 0`,
    [sprint.board_id, sprint.id],
  )
  let totalPoints = 0
  let donePoints = 0
  let doneCards = 0
  let unassignedCards = 0
  const cycleTimesHours: number[] = []
  for (const c of sprintCards) {
    const pts = c.story_points != null ? Number(c.story_points) : 0
    totalPoints += pts
    if (!c.assignee_user_id)
      unassignedCards++
    const isClosed = c.state_category === 'completed' || c.state_category === 'canceled' || (!c.state_category && c.github_state_mapping === 'closed')
    if (isClosed) {
      doneCards++
      donePoints += pts
      if (c.completed_at && c.created_at) {
        const diff = (Date.parse(c.completed_at) - Date.parse(c.created_at)) / 3600_000
        if (Number.isFinite(diff) && diff >= 0)
          cycleTimesHours.push(diff)
      }
    }
  }
  const blockedRow = await first<{ n: number }>(
    `SELECT COUNT(DISTINCT r.target_card_id) AS n
       FROM card_relations r
       JOIN cards target ON target.id = r.target_card_id AND target.sprint_id = ? AND target.is_archived = 0
       JOIN cards src ON src.id = r.source_card_id AND src.is_archived = 0
       JOIN board_columns scol ON scol.id = src.column_id
      WHERE r.relation_type = 'blocks'
        AND NOT (scol.state_category IN ('completed', 'canceled') OR (scol.state_category IS NULL AND scol.github_state_mapping = 'closed'))`,
    [sprint.id],
  )
  const avgCycleTimeHours = cycleTimesHours.length
    ? Math.round((cycleTimesHours.reduce((a, b) => a + b, 0) / cycleTimesHours.length) * 10) / 10
    : null
  return jsonResponse({
    sprint_id: sprint.id,
    total_cards: sprintCards.length,
    done_cards: doneCards,
    total_points: totalPoints,
    done_points: donePoints,
    completion_rate: sprintCards.length ? Math.round((doneCards / sprintCards.length) * 100) : 0,
    unassigned_cards: unassignedCards,
    blocked_cards: Number(blockedRow?.n || 0),
    avg_cycle_time_hours: avgCycleTimeHours,
  })
})

// Issue Export (CSV / JSON / Markdown) & Linear/GitHub CSV/JSON Import
route.get('/boards/:boardId/export', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const board = await findOwnedBoard(user, Number(request.params?.boardId))
  if (!board)
    return jsonResponse({ error: 'Board not found' }, 404)
  const format = (new URL(request.url, 'http://localhost').searchParams.get('format') || 'csv').toLowerCase()
  const [cols, cardRows, sprintRows] = await Promise.all([
    rows<any>('SELECT id, name FROM board_columns WHERE board_id = ?', [board.id]),
    rows<any>('SELECT * FROM cards WHERE board_id = ? AND is_archived = 0 ORDER BY position ASC, id ASC', [board.id]),
    rows<any>('SELECT id, name FROM sprints WHERE board_id = ?', [board.id]),
  ])
  const colName = new Map<number, string>(cols.map(c => [Number(c.id), String(c.name)]))
  const sprintName = new Map<number, string>(sprintRows.map(s => [Number(s.id), String(s.name)]))
  const formatted = cardRows.map(c => ({
    card_key: c.card_key,
    title: c.title,
    description: c.description || '',
    status: colName.get(Number(c.column_id)) || '',
    priority: c.priority,
    type: c.card_type,
    assignee: c.assignee_name || '',
    cycle: c.sprint_id ? (sprintName.get(Number(c.sprint_id)) || '') : '',
    points: c.story_points ?? '',
    due_date: c.due_date || '',
    labels: safeJsonArray(c.labels_json).map((l: any) => l?.name || l).filter(Boolean).join('; '),
    github_issue: c.github_issue_number ? `#${c.github_issue_number}` : '',
    created_at: c.created_at || '',
  }))
  if (format === 'json')
    return jsonResponse({ board: { id: board.id, name: board.name, key_prefix: board.key_prefix }, issues: formatted })
  if (format === 'md' || format === 'markdown') {
    const lines = [`# ${board.name} (${board.key_prefix})`, '']
    for (const item of formatted)
      lines.push(`- **${item.card_key}** [${item.status}] (${item.priority}) ${item.title}${item.assignee ? ` — @${item.assignee}` : ''}`)
    return new Response(`${lines.join('\n')}\n`, {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="${safeDownloadSlug(board.slug)}-issues.md"`,
      },
    })
  }
  const headers = ['ID', 'Title', 'Description', 'Status', 'Priority', 'Type', 'Assignee', 'Cycle', 'Estimate', 'Due Date', 'Labels', 'GitHub', 'Created']
  const csvLines = [
    headers.join(','),
    ...formatted.map(i => [i.card_key, i.title, i.description, i.status, i.priority, i.type, i.assignee, i.cycle, i.points, i.due_date, i.labels, i.github_issue, i.created_at].map(csvCell).join(',')),
  ]
  return new Response(`${csvLines.join('\n')}\n`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${safeDownloadSlug(board.slug)}-issues.csv"`,
    },
  })
}).rateLimit(30, 'minute')

route.post('/boards/:boardId/import', async (request: any) => {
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
  for (const c of cols) {
    colLookup.set(String(c.name).toLowerCase(), Number(c.id))
    colLookup.set(String(c.slug).toLowerCase(), Number(c.id))
  }
  const created: any[] = []
  const now = new Date().toISOString()
  await db.transaction(async () => {
    for (const item of incoming.slice(0, 250)) {
      const title = String(item.title || '').trim().slice(0, 255)
      if (!title)
        continue
      const statusLower = String(item.status || '').trim().toLowerCase()
      const colId = colLookup.get(statusLower) ?? Number(cols[0].id)
      const prioLower = String(item.priority || 'medium').toLowerCase()
      const priority = prioLower.includes('urg') ? 'urgent' : prioLower.includes('hi') ? 'high' : prioLower.includes('lo') ? 'low' : 'medium'
      const cardType = ['task', 'bug', 'feature', 'epic', 'issue'].includes(String(item.card_type)) ? String(item.card_type) : 'task'
      const labels = sanitizeLabelList(item.labels)
      const pts = item.story_points !== '' && item.story_points != null && Number.isFinite(Number(item.story_points)) ? Math.max(0, Number(item.story_points)) : null
      const dueDate = typeof item.due_date === 'string' && validDate(item.due_date.slice(0, 10)) ? item.due_date.slice(0, 10) : null
      const cardKey = await allocateCardKey(board)
      const destCol = cols.find(c => Number(c.id) === colId)
      const initialCompletedAt = resolveCompletedAt(destCol, null, now)
      const posRow = await first<{ pos: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE column_id = ?', [colId])
      const card = await first(
        `INSERT INTO cards (board_id, column_id, card_key, title, description, priority, card_type, position, story_points, due_date, labels_json, completed_at, is_archived, github_is_pr, github_sync_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'local', ?, ?) RETURNING *`,
        [board.id, colId, cardKey, title, String(item.description || '').slice(0, MAX_TEXT_FIELD), priority, cardType, Number(posRow?.pos ?? 0), pts, dueDate, JSON.stringify(labels), initialCompletedAt, now, now],
      )
      created.push(formatCard(card))
    }
  })
  if (created.length > 0)
    publishWorkspaceEvent({ type: 'board.updated', workspaceId: board.workspace_id, boardId: board.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, imported: created.length, cards: created }, 201)
}).rateLimit(15, 'minute').maxBodySize(2 * 1024 * 1024)

// Server-Side Saved Views CRUD
route.get('/views', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const list = await rows<any>(
    `SELECT * FROM saved_views
      WHERE workspace_id = ? AND (owner_user_id = ? OR is_shared = 1)
      ORDER BY position ASC, id ASC`,
    [workspace.id, user.id],
  )
  return jsonResponse({
    views: list.map(v => ({
      ...v,
      is_shared: Boolean(v.is_shared),
      filters: (() => { try { return JSON.parse(v.filters_json || '{}') } catch { return {} } })(),
      display: (() => { try { return JSON.parse(v.display_json || '{}') } catch { return {} } })(),
    })),
  })
})

route.post('/views', async (request: any) => {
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
})

route.patch('/views/:viewId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const view = await first('SELECT * FROM saved_views WHERE id = ?', [Number(request.params?.viewId)])
  if (!view || !await hasWorkspaceAccess(user, view.workspace_id))
    return jsonResponse({ error: 'View not found' }, 404)
  if (Number(view.owner_user_id) !== Number(user.id) && !await canManageWorkspace(user.id, view.workspace_id, user.selectedTeamId))
    return jsonResponse({ error: 'Forbidden' }, 403)
  const body = await readJsonBody(request)
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : view.name
  const isShared = body.is_shared !== undefined ? (body.is_shared ? 1 : 0) : view.is_shared
  const icon = body.icon === undefined ? view.icon : (String(body.icon || '').trim().slice(0, 40) || null)
  const filtersJson = body.filters && typeof body.filters === 'object' ? JSON.stringify(body.filters) : view.filters_json
  const displayJson = body.display && typeof body.display === 'object' ? JSON.stringify(body.display) : view.display_json
  if (filtersJson.length > MAX_JSON_FIELD || displayJson.length > MAX_JSON_FIELD)
    return invalid('filters', 'Saved view payload is too large.')
  const updated = await first(
    'UPDATE saved_views SET name = ?, is_shared = ?, icon = ?, filters_json = ?, display_json = ?, updated_at = ? WHERE id = ? RETURNING *',
    [name, isShared, icon, filtersJson, displayJson, new Date().toISOString(), view.id],
  )
  return jsonResponse({
    view: {
      ...updated,
      is_shared: Boolean(updated.is_shared),
      filters: (() => { try { return JSON.parse(updated.filters_json || '{}') } catch { return {} } })(),
      display: (() => { try { return JSON.parse(updated.display_json || '{}') } catch { return {} } })(),
    },
  })
})

route.delete('/views/:viewId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const view = await first('SELECT * FROM saved_views WHERE id = ?', [Number(request.params?.viewId)])
  if (!view || !await hasWorkspaceAccess(user, view.workspace_id))
    return jsonResponse({ error: 'View not found' }, 404)
  if (Number(view.owner_user_id) !== Number(user.id) && !await canManageWorkspace(user.id, view.workspace_id, user.selectedTeamId))
    return jsonResponse({ error: 'Forbidden' }, 403)
  await db.unsafe('DELETE FROM saved_views WHERE id = ?', [view.id])
  return jsonResponse({ ok: true, id: view.id })
})

// Triage Queue API
route.get('/triage', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const now = new Date().toISOString()
  const found = await rows<any>(
    `SELECT c.*, b.name AS board_name, b.key_prefix AS board_key_prefix, col.name AS column_name, col.color AS column_color
       FROM cards c
       JOIN boards b ON b.id = c.board_id AND b.workspace_id = ? AND b.is_archived = 0 AND b.member_user_id IS NULL
       JOIN board_columns col ON col.id = c.column_id
      WHERE c.is_archived = 0
        AND col.state_category = 'triage'
        AND (c.snoozed_until IS NULL OR c.snoozed_until <= ?)
      ORDER BY c.created_at ASC, c.id ASC
      LIMIT 100`,
    [workspace.id, now],
  )
  const { checklistMap, commentMap, subIssueMap, blockedByMap } = await hydrateCardCounts(found.map(r => Number(r.id)))
  return jsonResponse({
    items: found.map(r => ({
      ...formatCard(r, checklistMap.get(Number(r.id)), commentMap.get(Number(r.id)) ?? 0, {
        subIssues: subIssueMap.get(Number(r.id)),
        blockedByCount: blockedByMap.get(Number(r.id)) ?? 0,
      }),
      board_name: r.board_name,
      board_key_prefix: r.board_key_prefix,
      column_name: r.column_name,
      column_color: r.column_color,
    })),
  })
})

route.post('/triage/:cardId/accept', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card || card.is_archived)
    return jsonResponse({ error: 'Card not found' }, 404)
  const body = await readJsonBody(request)
  const fieldErr = await validateCardFields(card.board_id, body, card.sprint_id)
  if (fieldErr)
    return fieldErr
  const cols = await rows<any>('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [card.board_id])
  const dest = (body.column_id && cols.find(c => Number(c.id) === Number(body.column_id)))
    || cols.find(c => c.state_category === 'unstarted' || c.state_category === 'backlog')
    || cols.find(c => c.state_category !== 'triage')
    || cols[0]
  if (!dest)
    return jsonResponse({ error: 'Board has no destination column' }, 400)
  const priority = ['urgent', 'high', 'medium', 'low'].includes(String(body.priority)) ? String(body.priority) : card.priority
  const nextSprintId = body.sprint_id === undefined ? card.sprint_id : (body.sprint_id || null)
  const nextAssigneeId = body.assignee_user_id !== undefined ? body.assignee_user_id : card.assignee_user_id
  const nextAssigneeName = body.assignee_name !== undefined
    ? (String(body.assignee_name ?? '').trim().slice(0, 120) || null)
    : (body.assignee_user_id === null ? null : card.assignee_name)
  const now = new Date().toISOString()
  const nextCompletedAt = resolveCompletedAt(dest, card.completed_at, now)
  const updated = await db.transaction(async () => {
    if (Number(dest.id) !== Number(card.column_id))
      await placeCard(card, Number(dest.id), 0)
    const row = await first(
      'UPDATE cards SET column_id = ?, priority = ?, sprint_id = ?, assignee_user_id = ?, assignee_name = ?, completed_at = ?, snoozed_until = NULL, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *',
      [dest.id, priority, nextSprintId, nextAssigneeId, nextAssigneeName, nextCompletedAt, now, card.id],
    )
    await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name, action: 'triage.accepted', summary: `Accepted ${card.card_key} into ${dest.name}` })
    return row
  })
  publishWorkspaceEvent({ type: 'card.moved', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, card: await formatUpdatedCard(updated) })
})

route.post('/triage/:cardId/decline', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card || card.is_archived)
    return jsonResponse({ error: 'Card not found' }, 404)
  const cols = await rows<any>('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [card.board_id])
  const canceledCol = cols.find(c => c.state_category === 'canceled')
  const now = new Date().toISOString()
  const updated = await db.transaction(async () => {
    let row: any
    if (canceledCol) {
      if (Number(canceledCol.id) !== Number(card.column_id))
        await placeCard(card, Number(canceledCol.id), 0)
      row = await first('UPDATE cards SET column_id = ?, completed_at = NULL, snoozed_until = NULL, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *', [canceledCol.id, now, card.id])
    }
    else {
      row = await first('UPDATE cards SET is_archived = 1, snoozed_until = NULL, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *', [now, card.id])
      await compactLane(card.column_id)
    }
    await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name, action: 'triage.declined', summary: `Declined ${card.card_key}` })
    return row
  })
  publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, card: await formatUpdatedCard(updated) })
})

route.post('/triage/:cardId/duplicate', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card || card.is_archived)
    return jsonResponse({ error: 'Card not found' }, 404)
  const body = await readJsonBody(request)
  const targetId = Number(body.duplicate_of_card_id)
  if (!Number.isSafeInteger(targetId) || targetId <= 0 || targetId === card.id)
    return invalid('duplicate_of_card_id', 'Select the original issue to link as duplicate.')
  const target = await findOwnedCard(user, targetId)
  if (!target || target.workspace_id !== card.workspace_id)
    return jsonResponse({ error: 'Target card not found' }, 404)
  const now = new Date().toISOString()
  const cols = await rows<any>('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [card.board_id])
  const canceledCol = cols.find(c => c.state_category === 'canceled')
  const updated = await db.transaction(async () => {
    await db.unsafe(
      'INSERT OR IGNORE INTO card_relations (source_card_id, target_card_id, relation_type, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
      [card.id, target.id, 'duplicate_of', user.id, now],
    )
    let row: any
    if (canceledCol) {
      if (Number(canceledCol.id) !== Number(card.column_id))
        await placeCard(card, Number(canceledCol.id), 0)
      row = await first('UPDATE cards SET column_id = ?, completed_at = NULL, snoozed_until = NULL, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *', [canceledCol.id, now, card.id])
    }
    else {
      row = await first('UPDATE cards SET is_archived = 1, snoozed_until = NULL, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *', [now, card.id])
      await compactLane(card.column_id)
    }
    await recordActivity({ workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name, action: 'triage.duplicate', summary: `Marked ${card.card_key} as duplicate of ${target.card_key}` })
    return row
  })
  publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, card: await formatUpdatedCard(updated) })
})

route.post('/triage/:cardId/snooze', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const card = await findOwnedCard(user, Number(request.params?.cardId))
  if (!card || card.is_archived)
    return jsonResponse({ error: 'Card not found' }, 404)
  const body = await readJsonBody(request)
  const until = typeof body.until === 'string' && Number.isFinite(Date.parse(body.until))
    ? new Date(body.until).toISOString()
    : new Date(Date.now() + 24 * 3600_000).toISOString()
  const updated = await first('UPDATE cards SET snoozed_until = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *', [until, new Date().toISOString(), card.id])
  publishWorkspaceEvent({ type: 'card.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true, card: await formatUpdatedCard(updated) })
})

// Outbound Workspace Webhooks (Admin/Owner only)
route.get('/webhooks', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  if (!await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const hooks = await rows<any>('SELECT id, workspace_id, name, url, events_json, is_enabled, last_delivery_status, last_delivered_at, created_at, updated_at FROM workspace_webhooks WHERE workspace_id = ? ORDER BY id DESC', [workspace.id])
  return jsonResponse({
    webhooks: hooks.map(h => ({ ...h, is_enabled: Boolean(h.is_enabled), events: safeJsonArray(h.events_json) })),
  })
})

route.post('/webhooks', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  if (!await canManageWorkspace(user.id, workspace.id, user.selectedTeamId))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const countRow = await first<{ count: number }>('SELECT COUNT(*) AS count FROM workspace_webhooks WHERE workspace_id = ?', [workspace.id])
  if (Number(countRow?.count ?? 0) >= MAX_WORKSPACE_WEBHOOKS)
    return jsonResponse({ error: `Workspaces can configure up to ${MAX_WORKSPACE_WEBHOOKS} outbound webhooks.` }, 400)
  const body = await readJsonBody(request)
  const name = String(body.name || '').trim().slice(0, 120)
  if (!name)
    return invalid('name', 'Webhook name is required.')
  const checked = validateWebhookUrl(String(body.url || ''))
  if (!checked.ok)
    return invalid('url', checked.error)
  const rawSecret = typeof body.secret === 'string' && body.secret.trim() ? body.secret.trim().slice(0, 200) : crypto.randomUUID().replace(/-/g, '')
  const events = sanitizeWebhookEvents(body.events)
  const now = new Date().toISOString()
  const hook = await first(
    `INSERT INTO workspace_webhooks (workspace_id, name, url, secret_encrypted, events_json, is_enabled, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?) RETURNING id, workspace_id, name, url, events_json, is_enabled, last_delivery_status, last_delivered_at, created_at, updated_at`,
    [workspace.id, name, checked.url, encryptSecret(rawSecret), JSON.stringify(events), user.id, now, now],
  )
  return new Response(
    JSON.stringify({ webhook: { ...hook, is_enabled: Boolean(hook.is_enabled), events, secret: rawSecret, secret_preview: maskSecret(rawSecret) } }),
    { status: 201, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } },
  )
})

route.patch('/webhooks/:webhookId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const hook = await first('SELECT * FROM workspace_webhooks WHERE id = ?', [Number(request.params?.webhookId)])
  if (!hook || !await canManageWorkspace(user.id, hook.workspace_id, user.selectedTeamId))
    return jsonResponse({ error: 'Webhook not found' }, 404)
  const body = await readJsonBody(request)
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : hook.name
  let url = hook.url
  if (body.url !== undefined) {
    const checked = validateWebhookUrl(String(body.url || ''))
    if (!checked.ok)
      return invalid('url', checked.error)
    url = checked.url
  }
  const eventsJson = Array.isArray(body.events) ? JSON.stringify(sanitizeWebhookEvents(body.events)) : hook.events_json
  const isEnabled = body.is_enabled !== undefined ? (body.is_enabled ? 1 : 0) : hook.is_enabled
  let rotatedSecret: string | null = null
  let secretEnc = hook.secret_encrypted
  if (body.rotate_secret === true) {
    rotatedSecret = crypto.randomUUID().replace(/-/g, '')
    secretEnc = encryptSecret(rotatedSecret)
  }
  else if (typeof body.secret === 'string' && body.secret.trim()) {
    rotatedSecret = body.secret.trim().slice(0, 200)
    secretEnc = encryptSecret(rotatedSecret)
  }
  const updated = await first(
    `UPDATE workspace_webhooks SET name = ?, url = ?, secret_encrypted = ?, events_json = ?, is_enabled = ?, updated_at = ?
      WHERE id = ? RETURNING id, workspace_id, name, url, events_json, is_enabled, last_delivery_status, last_delivered_at, created_at, updated_at`,
    [name, url, secretEnc, eventsJson, isEnabled, new Date().toISOString(), hook.id],
  )
  return new Response(
    JSON.stringify({
      webhook: {
        ...updated,
        is_enabled: Boolean(updated.is_enabled),
        events: safeJsonArray(updated.events_json),
        ...(rotatedSecret ? { secret: rotatedSecret, secret_preview: maskSecret(rotatedSecret) } : {}),
      },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } },
  )
})

route.delete('/webhooks/:webhookId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const hook = await first('SELECT * FROM workspace_webhooks WHERE id = ?', [Number(request.params?.webhookId)])
  if (!hook || !await canManageWorkspace(user.id, hook.workspace_id, user.selectedTeamId))
    return jsonResponse({ error: 'Webhook not found' }, 404)
  await db.transaction(async () => {
    try {
      await db.unsafe('DELETE FROM workspace_webhook_deliveries WHERE webhook_id = ?', [hook.id])
    }
    catch {}
    await db.unsafe('DELETE FROM workspace_webhooks WHERE id = ?', [hook.id])
  })
  return jsonResponse({ ok: true, id: hook.id })
})

route.get('/webhooks/:webhookId/deliveries', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const hook = await first('SELECT id, workspace_id FROM workspace_webhooks WHERE id = ?', [Number(request.params?.webhookId)])
  if (!hook || !await canManageWorkspace(user.id, hook.workspace_id, user.selectedTeamId))
    return jsonResponse({ error: 'Webhook not found' }, 404)
  let deliveries: any[] = []
  try {
    deliveries = await rows<any>(
      `SELECT id, webhook_id, event_type, status, http_status, error, delivered_at
       FROM workspace_webhook_deliveries
       WHERE webhook_id = ?
       ORDER BY id DESC LIMIT 50`,
      [hook.id],
    )
  }
  catch {
    deliveries = []
  }
  return jsonResponse({ deliveries })
})

route.post('/webhooks/:webhookId/test', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const hook = await first('SELECT * FROM workspace_webhooks WHERE id = ?', [Number(request.params?.webhookId)])
  if (!hook || !await canManageWorkspace(user.id, hook.workspace_id, user.selectedTeamId))
    return jsonResponse({ error: 'Webhook not found' }, 404)
  const res = await deliverWebhookOnce(hook, 'webhook.test', { workspaceId: hook.workspace_id, actorUserId: user.id, actorName: user.name })
  return jsonResponse(res, res.ok ? 200 : 502)
}).rateLimit(20, 'minute')

// Workspace-wide Global Search, Cross-Board My Issues, Inbox & Real-Time SSE
route.get('/search', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const url = new URL(request.url, 'http://localhost')
  const rawQ = (url.searchParams.get('q') || '').trim()
  const q = rawQ.toLowerCase()
  const priority = (url.searchParams.get('priority') || '').trim().toLowerCase()
  const boardId = Number(url.searchParams.get('board_id'))
  const assigneeId = Number(url.searchParams.get('assignee_id'))
  const label = (url.searchParams.get('label') || '').trim().toLowerCase()
  const stateCategory = (url.searchParams.get('state_category') || '').trim().toLowerCase()
  const hasPr = url.searchParams.get('has_pr')
  const dueBefore = (url.searchParams.get('due_before') || '').trim()
  const dueAfter = (url.searchParams.get('due_after') || '').trim()
  const includeArchived = ['1', 'true'].includes(url.searchParams.get('include_archived') || '')
  const rawLimit = Number(url.searchParams.get('limit'))
  const limit = Math.max(1, Math.min(50, Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 25))

  const facetParams: unknown[] = [workspace.id]
  let facetWhere = `b.workspace_id = ? AND b.is_archived = 0 AND b.member_user_id IS NULL${includeArchived ? '' : ' AND c.is_archived = 0'}`
  if (Number.isSafeInteger(boardId) && boardId > 0) {
    facetWhere += ' AND c.board_id = ?'
    facetParams.push(boardId)
  }
  if (['urgent', 'high', 'medium', 'low'].includes(priority)) {
    facetWhere += ' AND c.priority = ?'
    facetParams.push(priority)
  }
  if (Number.isSafeInteger(assigneeId) && assigneeId > 0) {
    facetWhere += ' AND c.assignee_user_id = ?'
    facetParams.push(assigneeId)
  }
  if (label) {
    facetWhere += ` AND EXISTS (SELECT 1 FROM json_each(COALESCE(c.labels_json, '[]')) je WHERE LOWER(json_extract(je.value, '$.name')) = ?)`
    facetParams.push(label)
  }
  if (STATE_CATEGORIES.includes(stateCategory as any)) {
    facetWhere += ' AND col.state_category = ?'
    facetParams.push(stateCategory)
  }
  if (hasPr === '1' || hasPr === 'true')
    facetWhere += ' AND c.github_pr_number IS NOT NULL'
  if (validDate(dueBefore) && dueBefore) {
    facetWhere += ' AND c.due_date IS NOT NULL AND c.due_date <= ?'
    facetParams.push(dueBefore)
  }
  if (validDate(dueAfter) && dueAfter) {
    facetWhere += ' AND c.due_date IS NOT NULL AND c.due_date >= ?'
    facetParams.push(dueAfter)
  }

  let found: any[] = []
  const boundedQ = rawQ.slice(0, 200)
  const ftsTerms = boundedQ.split(/\s+/).map(t => t.replace(/[^\p{L}\p{N}_-]/gu, '')).filter(Boolean).slice(0, 12)
  let usedFts = false
  if (ftsTerms.length > 0) {
    const ftsQuery = ftsTerms.map(t => `"${t}"*`).join(' AND ')
    try {
      found = ((await db.unsafe(
        `SELECT c.*, b.name AS board_name, b.key_prefix AS board_key_prefix, col.name AS column_name, col.slug AS column_slug, col.color AS column_color,
                bm25(cards_fts, 10.0, 5.0, 1.0, 2.0) AS rank
         FROM cards_fts
         JOIN cards c ON c.id = cards_fts.rowid
         JOIN boards b ON b.id = c.board_id
         LEFT JOIN board_columns col ON col.id = c.column_id
         WHERE cards_fts MATCH ? AND ${facetWhere}
         ORDER BY rank ASC, c.updated_at DESC
         LIMIT ?`,
        [ftsQuery, ...facetParams, limit],
      )) as unknown as any[]) ?? []
      usedFts = true
    }
    catch {
      usedFts = false
    }
  }
  if (!usedFts || (q && found.length === 0)) {
    const likeParams = [...facetParams]
    let where = facetWhere
    if (q) {
      const escapedQ = q.slice(0, 200).replace(/[\\%_]/g, '\\$&')
      const like = `%${escapedQ}%`
      where += ` AND (LOWER(c.card_key) LIKE ? ESCAPE '\\' OR LOWER(c.title) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(c.description, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(c.labels_json, '')) LIKE ? ESCAPE '\\')`
      likeParams.push(like, like, like, like)
    }
    likeParams.push(limit)
    found = ((await db.unsafe(
      `SELECT c.*, b.name AS board_name, b.key_prefix AS board_key_prefix, col.name AS column_name, col.slug AS column_slug, col.color AS column_color
       FROM cards c
       JOIN boards b ON b.id = c.board_id
       LEFT JOIN board_columns col ON col.id = c.column_id
       WHERE ${where}
       ORDER BY c.updated_at DESC, c.id DESC
       LIMIT ?`,
      likeParams,
    )) as unknown as any[]) ?? []
  }
  const { checklistMap, commentMap, subIssueMap, blockedByMap } = await hydrateCardCounts(found.map(r => Number(r.id)))
  return jsonResponse({
    results: found.map(r => ({
      ...formatCard(r, checklistMap.get(Number(r.id)), commentMap.get(Number(r.id)) ?? 0, {
        subIssues: subIssueMap.get(Number(r.id)),
        blockedByCount: blockedByMap.get(Number(r.id)) ?? 0,
      }),
      board_name: r.board_name,
      board_key_prefix: r.board_key_prefix,
      column_name: r.column_name,
      column_slug: r.column_slug,
      column_color: r.column_color,
    })),
  })
}).rateLimit(120, 'minute')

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
    extra = `AND EXISTS (SELECT 1 FROM activity_logs al WHERE al.card_id = c.id AND al.action = 'card.created' AND (al.actor_user_id = ? OR (al.actor_user_id IS NULL AND LOWER(al.actor_name) = LOWER(?))))`
    params.push(user.id, user.name || '')
  }
  else if (tab === 'activity') {
    extra = `AND (c.assignee_user_id = ? OR EXISTS (SELECT 1 FROM activity_logs al WHERE al.card_id = c.id AND (al.actor_user_id = ? OR (al.actor_user_id IS NULL AND LOWER(al.actor_name) = LOWER(?)))))`
    params.push(user.id, user.id, user.name || '')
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
         SUM(CASE WHEN EXISTS (SELECT 1 FROM activity_logs al WHERE al.card_id = c.id AND al.action = 'card.created' AND (al.actor_user_id = ? OR (al.actor_user_id IS NULL AND LOWER(al.actor_name) = LOWER(?)))) THEN 1 ELSE 0 END) AS created,
         SUM(CASE WHEN c.assignee_user_id = ? OR EXISTS (SELECT 1 FROM activity_logs al WHERE al.card_id = c.id AND (al.actor_user_id = ? OR (al.actor_user_id IS NULL AND LOWER(al.actor_name) = LOWER(?)))) THEN 1 ELSE 0 END) AS activity
       FROM cards c
       JOIN boards b ON b.id = c.board_id
       LEFT JOIN board_columns col ON col.id = c.column_id
       WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0 AND b.member_user_id IS NULL`,
      [user.id, user.id, user.id, user.name || '', user.id, user.id, user.name || '', workspace.id],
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
  const includeArchived = ['1', 'true'].includes(url.searchParams.get('include_archived') || '')
  const firstName = String(user.name || '').trim().toLowerCase().split(/\s+/)[0] || ''
  const emailHandle = String(user.email || '').trim().toLowerCase().split('@')[0] || ''
  const escapeLike = (v: string) => v.replace(/[\\%_]/g, '\\$&')
  const escapeRx = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const mentionA = firstName ? `%@${escapeLike(firstName)}%` : '%@__never__%'
  const mentionB = emailHandle ? `%@${escapeLike(emailHandle)}%` : '%@__never__%'
  const mentionRxA = firstName ? new RegExp(`(?:^|[\\s(\\[.,;:!?"'])@${escapeRx(firstName)}(?=$|[\\s)\\].,;:!?"'])`, 'i') : null
  const mentionRxB = emailHandle ? new RegExp(`(?:^|[\\s(\\[.,;:!?"'])@${escapeRx(emailHandle)}(?=$|[\\s)\\].,;:!?"'])`, 'i') : null
  const now = new Date().toISOString()
  let rawItems: any[] = []
  let trueUnreadCount: number | null = null
  try {
    rawItems = ((await db.unsafe(
      `SELECT a.*, c.card_key, c.title AS card_title, c.board_id AS card_board_id, c.priority AS card_priority,
              c.assignee_user_id AS card_assignee_user_id, b.name AS board_name, b.color AS board_color,
              s.read_at AS state_read_at, s.archived_at AS state_archived_at, s.snoozed_until AS state_snoozed_until
       FROM activity_logs a
       LEFT JOIN cards c ON c.id = a.card_id
       LEFT JOIN boards b ON b.id = COALESCE(c.board_id, a.board_id)
       LEFT JOIN inbox_item_states s ON s.activity_log_id = a.id AND s.user_id = ?
       WHERE a.workspace_id = ?
         AND ((a.actor_user_id IS NOT NULL AND a.actor_user_id != ?) OR (a.actor_user_id IS NULL AND LOWER(COALESCE(a.actor_name, '')) != LOWER(?)))
         ${includeArchived ? '' : 'AND s.archived_at IS NULL AND (s.snoozed_until IS NULL OR s.snoozed_until <= ?)'}
         AND (
           c.assignee_user_id = ?
           OR LOWER(a.summary) LIKE ? ESCAPE '\\'
           OR LOWER(a.summary) LIKE ? ESCAPE '\\'
           OR a.action = 'github.pr_linked'
         )
       ORDER BY a.id DESC
       LIMIT ?`,
      includeArchived
        ? [user.id, workspace.id, user.id, user.name || '', user.id, mentionA, mentionB, limit]
        : [user.id, workspace.id, user.id, user.name || '', now, user.id, mentionA, mentionB, limit],
    )) as unknown as any[]) ?? []
    const unreadCandidates = await rows<{ summary: string | null, action: string | null, card_assignee_user_id: number | null }>(
      `SELECT a.summary, a.action, c.assignee_user_id AS card_assignee_user_id
       FROM activity_logs a
       LEFT JOIN cards c ON c.id = a.card_id
       LEFT JOIN inbox_item_states s ON s.activity_log_id = a.id AND s.user_id = ?
       WHERE a.workspace_id = ?
         AND ((a.actor_user_id IS NOT NULL AND a.actor_user_id != ?) OR (a.actor_user_id IS NULL AND LOWER(COALESCE(a.actor_name, '')) != LOWER(?)))
         AND s.read_at IS NULL AND s.archived_at IS NULL AND (s.snoozed_until IS NULL OR s.snoozed_until <= ?)
         AND (
           c.assignee_user_id = ?
           OR LOWER(a.summary) LIKE ? ESCAPE '\\'
           OR LOWER(a.summary) LIKE ? ESCAPE '\\'
           OR a.action = 'github.pr_linked'
         )
       ORDER BY a.id DESC
       LIMIT 500`,
      [user.id, workspace.id, user.id, user.name || '', now, user.id, mentionA, mentionB],
    )
    trueUnreadCount = unreadCandidates.filter((row) => {
      if (Number(row.card_assignee_user_id) === Number(user.id) || row.action === 'github.pr_linked')
        return true
      const text = String(row.summary || '')
      return Boolean((mentionRxA && mentionRxA.test(text)) || (mentionRxB && mentionRxB.test(text)))
    }).length
  }
  catch {
    rawItems = ((await db.unsafe(
      `SELECT a.*, c.card_key, c.title AS card_title, c.board_id AS card_board_id, c.priority AS card_priority,
              c.assignee_user_id AS card_assignee_user_id, b.name AS board_name, b.color AS board_color
       FROM activity_logs a
       LEFT JOIN cards c ON c.id = a.card_id
       LEFT JOIN boards b ON b.id = COALESCE(c.board_id, a.board_id)
       WHERE a.workspace_id = ?
         AND LOWER(COALESCE(a.actor_name, '')) != LOWER(?)
         AND (
           c.assignee_user_id = ?
           OR LOWER(a.summary) LIKE ? ESCAPE '\\'
           OR LOWER(a.summary) LIKE ? ESCAPE '\\'
           OR a.action = 'github.pr_linked'
         )
       ORDER BY a.id DESC
       LIMIT ?`,
      [workspace.id, user.name || '', user.id, mentionA, mentionB, limit],
    )) as unknown as any[]) ?? []
  }

  const items = rawItems.map((item) => {
    const summaryText = String(item.summary || '')
    const isMention = Boolean((mentionRxA && mentionRxA.test(summaryText)) || (mentionRxB && mentionRxB.test(summaryText)))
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
      unread: !item.state_read_at,
      read_at: item.state_read_at ?? null,
      archived_at: item.state_archived_at ?? null,
      snoozed_until: item.state_snoozed_until ?? null,
    }
  }).filter((item) => {
    // Drop substring false-positive mentions if item was only matched by LIKE fallback
    const assigned = Number(item.card_assignee_user_id) === Number(user.id)
    return assigned || item.action === 'github.pr_linked' || item.reason === 'mention'
  })

  return jsonResponse({
    items,
    unreadCount: trueUnreadCount ?? items.filter(i => i.unread).length,
    lastSeenAt: null,
  })
})

route.post('/inbox/:activityId/state', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const activityId = Number(request.params?.activityId)
  if (!Number.isSafeInteger(activityId) || activityId <= 0)
    return invalid('activityId', 'Invalid inbox item ID.')
  const act = await first('SELECT id, workspace_id FROM activity_logs WHERE id = ? AND workspace_id = ?', [activityId, workspace.id])
  if (!act)
    return jsonResponse({ error: 'Inbox item not found' }, 404)
  const body = await readJsonBody(request)
  const now = new Date().toISOString()
  const existing = await first('SELECT * FROM inbox_item_states WHERE user_id = ? AND activity_log_id = ?', [user.id, activityId])
  const readAt = body.read === true ? (existing?.read_at || now) : body.read === false ? null : (existing?.read_at ?? null)
  const archivedAt = body.archive === true ? (existing?.archived_at || now) : body.archive === false ? null : (existing?.archived_at ?? null)
  const snoozedUntil = body.snooze_until !== undefined
    ? (body.snooze_until && Number.isFinite(Date.parse(String(body.snooze_until))) ? new Date(String(body.snooze_until)).toISOString() : null)
    : (existing?.snoozed_until ?? null)
  await db.unsafe(
    `INSERT INTO inbox_item_states (user_id, workspace_id, activity_log_id, read_at, archived_at, snoozed_until, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, activity_log_id) DO UPDATE SET
       read_at = excluded.read_at,
       archived_at = excluded.archived_at,
       snoozed_until = excluded.snoozed_until,
       updated_at = excluded.updated_at`,
    [user.id, workspace.id, activityId, readAt, archivedAt, snoozedUntil, now, now],
  )
  return jsonResponse({ ok: true, activity_log_id: activityId, read_at: readAt, archived_at: archivedAt, snoozed_until: snoozedUntil })
})

route.post('/inbox/read-all', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const body = await readJsonBody(request)
  const rawIds = Array.isArray(body.ids)
    ? body.ids.map(Number).filter(n => Number.isSafeInteger(n) && n > 0).slice(0, 200)
    : null
  const ids = rawIds
    ? (rawIds.length
        ? (await rows<{ id: number }>(
            'SELECT id FROM activity_logs WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))',
            [workspace.id, JSON.stringify(rawIds)],
          )).map(r => Number(r.id))
        : [])
    : (await rows<{ id: number }>('SELECT id FROM activity_logs WHERE workspace_id = ? ORDER BY id DESC LIMIT 100', [workspace.id])).map(r => Number(r.id))
  const now = new Date().toISOString()
  await db.transaction(async () => {
    for (const id of ids) {
      await db.unsafe(
        `INSERT INTO inbox_item_states (user_id, workspace_id, activity_log_id, read_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, activity_log_id) DO UPDATE SET read_at = COALESCE(inbox_item_states.read_at, excluded.read_at), updated_at = excluded.updated_at`,
        [user.id, workspace.id, id, now, now, now],
      )
    }
  })
  return jsonResponse({ ok: true, marked: ids.length })
})

route.get('/events/stream', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  if (!acquireUserStreamSlot(user.id, 5))
    return jsonResponse({ error: 'Too many concurrent event streams.' }, 429)
  const url = new URL(request.url, 'http://localhost')
  const rawLastId = request.headers?.get?.('last-event-id') || url.searchParams.get('lastEventId') || ''
  const lastEventId = Number(rawLastId)
  const encoder = new TextEncoder()
  let cleanup: (() => void) | null = null
  let released = false
  const releaseSlot = () => {
    if (!released) {
      released = true
      releaseUserStreamSlot(user.id)
    }
  }
  try {
    const stream = new ReadableStream({
      start(controller) {
        let unregisterCloser: (() => void) | null = null
        const send = (chunk: string) => {
          try {
            controller.enqueue(encoder.encode(chunk))
          }
          catch {
            cleanup?.()
          }
        }
        send(`retry: 3000\nevent: connected\ndata: ${JSON.stringify({ workspaceId: workspace.id, userId: user.id })}\n\n`)
        if (hasStreamEpochGap(lastEventId)) {
          send(`event: reset\ndata: ${JSON.stringify({ reason: 'epoch_changed', workspaceId: workspace.id })}\n\n`)
        }
        else if (Number.isFinite(lastEventId) && lastEventId > 0) {
          for (const missed of getWorkspaceEventsSince(workspace.id, lastEventId))
            send(`id: ${missed.id}\nevent: ${missed.type}\ndata: ${JSON.stringify(missed)}\n\n`)
        }
        const unsub = subscribeWorkspaceEvents(workspace.id, (evt) => {
          send(`id: ${evt.id}\nevent: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`)
        })
        const ping = setInterval(() => send(': ping\n\n'), 25_000)
        cleanup = () => {
          clearInterval(ping)
          unsub()
          unregisterCloser?.()
          unregisterCloser = null
          releaseSlot()
        }
        unregisterCloser = registerStreamCloser(() => {
          cleanup?.()
          try { controller.close() } catch {}
        })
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
        'X-Accel-Buffering': 'no',
      },
    })
  }
  catch (err) {
    releaseSlot()
    throw err
  }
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
}).rateLimit(15, 'minute')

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
    try {
      await db.unsafe('DELETE FROM github_webhook_deliveries WHERE connection_id = ?', [conn.id])
    }
    catch {}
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
}).rateLimit(20, 'minute')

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
}).rateLimit(20, 'minute')

// Verify the exact delivered bytes, then restrict fan-out to matching connections.
route.patch('/me/profile', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const body = await readJsonBody(request)
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : user.name
  let githubLogin: string | null | undefined
  if (body.github_login !== undefined) {
    const cleaned = String(body.github_login ?? '').trim().replace(/^@/, '')
    if (cleaned && !/^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(cleaned))
      return invalid('github_login', 'Enter a valid GitHub username (letters, numbers, single hyphens, max 39 chars).')
    githubLogin = cleaned || null
  }
  let avatar: string | null | undefined
  if (body.avatar !== undefined) {
    const cleaned = String(body.avatar ?? '').trim()
    if (cleaned) {
      let parsed: URL
      try {
        parsed = new URL(cleaned)
      }
      catch {
        return invalid('avatar', 'Avatar must be a valid https:// URL.')
      }
      if (parsed.protocol !== 'https:' || cleaned.length > 500)
        return invalid('avatar', 'Avatar must be an https:// URL up to 500 characters.')
      avatar = parsed.toString()
    }
    else {
      avatar = null
    }
  }
  const now = new Date().toISOString()
  await db.transaction(async () => {
    const sets = ['name = ?', 'updated_at = ?']
    const params: unknown[] = [name, now]
    if (githubLogin !== undefined) {
      sets.push('github_login = ?')
      params.push(githubLogin)
    }
    if (avatar !== undefined) {
      sets.push('avatar = ?')
      params.push(avatar)
    }
    params.push(user.id)
    await db.unsafe(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, params)
    if (name !== user.name) {
      await db.unsafe('UPDATE cards SET assignee_name = ? WHERE assignee_user_id = ?', [name, user.id])
    }
    if (avatar !== undefined) {
      await db.unsafe('UPDATE cards SET assignee_avatar = ? WHERE assignee_user_id = ?', [avatar, user.id])
    }
  })
  const updated = await first('SELECT id, name, email, avatar, github_login FROM users WHERE id = ?', [user.id])
  return jsonResponse({ user: updated })
})

// Self-service Personal Access Token (PAT) Management
route.get('/me/tokens', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const tokens = await rows<any>(
    `SELECT id, name, scopes, expires_at, created_at, updated_at
     FROM oauth_access_tokens
     WHERE (tokenable_id = ? OR user_id = ?) AND revoked = 0
     ORDER BY id DESC LIMIT 50`,
    [user.id, user.id],
  )
  return jsonResponse({ tokens })
})

route.post('/me/tokens', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const body = await readJsonBody(request)
  const name = String(body.name || '').trim().slice(0, 80)
  if (!name)
    return invalid('name', 'Token name is required.')
  const rawScopes = Array.isArray(body.scopes)
    ? body.scopes.map(s => String(s || '').trim()).filter(Boolean).slice(0, 10)
    : ['*']
  const scopes = rawScopes.length ? rawScopes : ['*']
  const rawDays = Number(body.expires_in_days)
  const days = Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 365 ? Math.trunc(rawDays) : 90
  const minted = await createToken(Number(user.id), name, scopes, { expiresInMinutes: days * 24 * 60 })
  return new Response(JSON.stringify({
    token: {
      id: Number(minted.accessToken.id),
      name: minted.accessToken.name,
      scopes: minted.accessToken.scopes,
      expires_at: minted.accessToken.expiresAt ? minted.accessToken.expiresAt.toISOString() : null,
      access_token: minted.plainTextToken,
      token_type: 'Bearer',
    },
  }), {
    status: 201,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}).rateLimit(20, 'minute')

route.delete('/me/tokens/:tokenId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const tokenId = Number(request.params?.tokenId)
  if (!Number.isSafeInteger(tokenId) || tokenId <= 0)
    return invalid('tokenId', 'Invalid token ID.')
  const existing = await first(
    'SELECT id FROM oauth_access_tokens WHERE id = ? AND (tokenable_id = ? OR user_id = ?) AND revoked = 0',
    [tokenId, user.id, user.id],
  )
  if (!existing)
    return jsonResponse({ error: 'Token not found' }, 404)
  await db.unsafe(
    'UPDATE oauth_access_tokens SET revoked = 1, updated_at = ? WHERE id = ? AND (tokenable_id = ? OR user_id = ?)',
    [new Date().toISOString(), tokenId, user.id, user.id],
  )
  return jsonResponse({ ok: true, id: tokenId })
})

// Workspace Activity Feed & Cross-Board Analytics
route.get('/workspace/activity', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const url = new URL(request.url, 'http://localhost')
  const rawLimit = Number(url.searchParams.get('limit'))
  const limit = Math.max(1, Math.min(100, Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 40))
  const beforeId = Number(url.searchParams.get('before_id'))
  const actionPrefix = (url.searchParams.get('action') || '').trim().toLowerCase()
  const params: unknown[] = [workspace.id]
  let where = 'a.workspace_id = ?'
  if (Number.isSafeInteger(beforeId) && beforeId > 0) {
    where += ' AND a.id < ?'
    params.push(beforeId)
  }
  if (actionPrefix && /^[a-z0-9._-]{1,40}$/.test(actionPrefix)) {
    where += ' AND LOWER(a.action) LIKE ?'
    params.push(`${actionPrefix}%`)
  }
  params.push(limit + 1)
  const found = await rows<any>(
    `SELECT a.*, c.card_key, c.title AS card_title, b.name AS board_name
     FROM activity_logs a
     LEFT JOIN cards c ON c.id = a.card_id
     LEFT JOIN boards b ON b.id = COALESCE(c.board_id, a.board_id)
     WHERE ${where}
     ORDER BY a.id DESC
     LIMIT ?`,
    params,
  )
  const hasMore = found.length > limit
  if (hasMore)
    found.pop()
  return jsonResponse({
    activities: found,
    nextBeforeId: hasMore && found.length ? Number(found[found.length - 1]!.id) : null,
  })
})

route.get('/workspace/analytics', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  const closedSql = `(col.state_category IN ('completed', 'canceled') OR (col.state_category IS NULL AND col.github_state_mapping = 'closed'))`
  const completedSql = `(col.state_category = 'completed' OR (col.state_category IS NULL AND col.github_state_mapping = 'closed'))`
  const today = new Date().toISOString().slice(0, 10)
  const d7 = new Date(Date.now() - 7 * 86400_000).toISOString()
  const d30 = new Date(Date.now() - 30 * 86400_000).toISOString()
  const [summary, throughput, completedRows] = await Promise.all([
    first<any>(
      `SELECT
         COUNT(*) AS total_cards,
         SUM(CASE WHEN NOT ${closedSql} THEN 1 ELSE 0 END) AS open_cards,
         SUM(CASE WHEN ${completedSql} THEN 1 ELSE 0 END) AS completed_cards,
         SUM(CASE WHEN NOT ${closedSql} AND c.due_date IS NOT NULL AND substr(c.due_date, 1, 10) < ? THEN 1 ELSE 0 END) AS overdue_cards,
         SUM(CASE WHEN NOT ${closedSql} AND c.assignee_user_id IS NULL THEN 1 ELSE 0 END) AS unassigned_cards,
         SUM(CASE WHEN NOT ${closedSql} AND c.priority = 'urgent' THEN 1 ELSE 0 END) AS urgent_open,
         SUM(CASE WHEN NOT ${closedSql} AND c.priority = 'high' THEN 1 ELSE 0 END) AS high_open
       FROM cards c
       JOIN boards b ON b.id = c.board_id
       LEFT JOIN board_columns col ON col.id = c.column_id
       WHERE b.workspace_id = ? AND b.is_archived = 0 AND b.member_user_id IS NULL AND c.is_archived = 0`,
      [today, workspace.id],
    ),
    first<any>(
      `SELECT
         SUM(CASE WHEN c.completed_at >= ? THEN 1 ELSE 0 END) AS completed_7d,
         SUM(CASE WHEN c.completed_at >= ? THEN 1 ELSE 0 END) AS completed_30d,
         SUM(CASE WHEN c.created_at >= ? THEN 1 ELSE 0 END) AS created_7d,
         SUM(CASE WHEN c.created_at >= ? THEN 1 ELSE 0 END) AS created_30d
       FROM cards c
       JOIN boards b ON b.id = c.board_id
       WHERE b.workspace_id = ? AND b.is_archived = 0 AND b.member_user_id IS NULL AND c.is_archived = 0`,
      [d7, d30, d7, d30, workspace.id],
    ),
    rows<{ created_at: string, completed_at: string }>(
      `SELECT c.created_at, c.completed_at
       FROM cards c
       JOIN boards b ON b.id = c.board_id
       WHERE b.workspace_id = ? AND b.is_archived = 0 AND b.member_user_id IS NULL AND c.is_archived = 0
         AND c.completed_at IS NOT NULL AND c.completed_at >= ?
       LIMIT 200`,
      [workspace.id, d30],
    ),
  ])
  const hours = completedRows
    .map(r => (Date.parse(r.completed_at) - Date.parse(r.created_at)) / 3600_000)
    .filter(h => Number.isFinite(h) && h >= 0)
    .sort((a, b) => a - b)
  const medianCycleHours = hours.length ? Math.round(hours[Math.floor(hours.length / 2)]! * 10) / 10 : null
  return jsonResponse({
    workspace_id: workspace.id,
    total_cards: Number(summary?.total_cards || 0),
    open_cards: Number(summary?.open_cards || 0),
    completed_cards: Number(summary?.completed_cards || 0),
    overdue_cards: Number(summary?.overdue_cards || 0),
    unassigned_cards: Number(summary?.unassigned_cards || 0),
    urgent_open: Number(summary?.urgent_open || 0),
    high_open: Number(summary?.high_open || 0),
    completed_7d: Number(throughput?.completed_7d || 0),
    completed_30d: Number(throughput?.completed_30d || 0),
    created_7d: Number(throughput?.created_7d || 0),
    created_30d: Number(throughput?.created_30d || 0),
    median_cycle_hours_30d: medianCycleHours,
  })
})

// Team Member Invitations & Role Management
route.get('/team/invitations/preview', async (request: any) => {
  const token = (new URL(request.url, 'http://localhost').searchParams.get('token') || '').trim()
  if (!token || token.length < 16 || token.length > 200)
    return jsonResponse({ error: 'Invalid invitation token.' }, 400)
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const inv = await first<any>(
    `SELECT ti.id, ti.email, ti.role, ti.status, ti.expires_at, t.name AS team_name
     FROM team_invitations ti
     JOIN teams t ON t.id = ti.team_id
     WHERE ti.token_hash = ? LIMIT 1`,
    [tokenHash],
  )
  if (!inv || inv.status !== 'pending')
    return jsonResponse({ error: 'Invitation not found or no longer active.' }, 404)
  if (inv.expires_at && Date.parse(inv.expires_at) < Date.now())
    return jsonResponse({ error: 'This invitation has expired.' }, 410)
  const [localPart, domainPart] = String(inv.email || '').split('@')
  const maskedEmail = localPart && domainPart ? `${localPart.slice(0, 2)}***@${domainPart}` : ''
  return jsonResponse({
    invitation: {
      team_name: inv.team_name,
      role: inv.role,
      masked_email: maskedEmail,
      expires_at: inv.expires_at,
    },
  })
}).rateLimit(30, 'minute')

route.post('/team/invitations/accept', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const body = await readJsonBody(request)
  const token = String(body.token || '').trim()
  if (!token || token.length < 16 || token.length > 200)
    return invalid('token', 'A valid invitation token is required.')
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const outcome = await db.transaction(async () => {
    const inv = await first<any>('SELECT * FROM team_invitations WHERE token_hash = ? LIMIT 1', [tokenHash])
    if (!inv || inv.status !== 'pending')
      return { status: 404, body: { error: 'Invitation not found or already used.' } }
    if (inv.expires_at && Date.parse(inv.expires_at) < Date.now())
      return { status: 410, body: { error: 'This invitation has expired.' } }
    if (String(inv.email || '').toLowerCase() !== String(user.email || '').toLowerCase())
      return { status: 403, body: { error: 'Sign in with the invited email address to accept this invitation.' } }
    const now = new Date().toISOString()
    const existingMember = await first<any>(
      'SELECT * FROM team_members WHERE team_id = ? AND user_id = ? LIMIT 1',
      [inv.team_id, user.id],
    )
    if (existingMember) {
      await db.unsafe(
        'UPDATE team_members SET status = \'active\', role = ?, updated_at = ? WHERE id = ?',
        [inv.role || 'member', now, existingMember.id],
      )
    }
    else {
      await db.unsafe(
        'INSERT INTO team_members (uuid, team_id, user_id, role, status, created_at, updated_at) VALUES (?, ?, ?, ?, \'active\', ?, ?)',
        [crypto.randomUUID(), inv.team_id, user.id, inv.role || 'member', now, now],
      )
    }
    const countRow = await first<{ n: number }>('SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND status = \'active\'', [inv.team_id])
    await db.unsafe('UPDATE teams SET member_count = ?, updated_at = ? WHERE id = ?', [Number(countRow?.n ?? 1), now, inv.team_id])
    await db.unsafe(
      'UPDATE team_invitations SET status = \'accepted\', pending_key = NULL, accepted_by_user_id = ?, accepted_at = ?, updated_at = ? WHERE id = ?',
      [user.id, now, now, inv.id],
    )
    return { status: 200, body: { ok: true, team_id: inv.team_id, role: inv.role } }
  })
  return jsonResponse(outcome.body, outcome.status)
}).rateLimit(20, 'minute')

route.get('/team/invitations', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const teamContext = await resolveUserTeamContext(user.id, request)
  if (!teamContext.activeTeam)
    return jsonResponse({ invitations: [] })
  const workspace = await ensureUserWorkspace(user, request, teamContext)
  if (!await canManageWorkspace(user.id, workspace.id, teamContext.activeTeam.id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const invitations = await rows<any>(
    `SELECT id, team_id, email, role, status, delivery_status, expires_at, accepted_at, revoked_at, created_at
     FROM team_invitations WHERE team_id = ? ORDER BY id DESC LIMIT 100`,
    [teamContext.activeTeam.id],
  )
  return jsonResponse({ invitations })
})

route.post('/team/invitations', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const teamContext = await resolveUserTeamContext(user.id, request)
  if (!teamContext.activeTeam)
    return jsonResponse({ error: 'Create or switch to a team workspace before inviting members.' }, 400)
  const workspace = await ensureUserWorkspace(user, request, teamContext)
  if (!await canManageWorkspace(user.id, workspace.id, teamContext.activeTeam.id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const body = await readJsonBody(request)
  const email = String(body.email || '').trim().toLowerCase()
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255)
    return invalid('email', 'Enter a valid email address.')
  const alreadyMember = await first(
    `SELECT tm.id FROM team_members tm JOIN users u ON u.id = tm.user_id
     WHERE tm.team_id = ? AND tm.status = 'active' AND LOWER(u.email) = LOWER(?) LIMIT 1`,
    [teamContext.activeTeam.id, email],
  )
  if (alreadyMember)
    return jsonResponse({ error: 'That person is already an active member of this team.' }, 409)
  const role = ['admin', 'member'].includes(String(body.role || 'member')) ? String(body.role || 'member') : 'member'
  const rawToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')
  const tokenHash = createHash('sha256').update(rawToken).digest('hex')
  const pendingKey = `${teamContext.activeTeam.id}:${email}`
  const now = new Date().toISOString()
  const expiresAt = new Date(Date.now() + 7 * 86400_000).toISOString()
  const existing = await first('SELECT id FROM team_invitations WHERE pending_key = ? AND status = \'pending\' LIMIT 1', [pendingKey])
  if (existing)
    return jsonResponse({ error: 'A pending invitation already exists for this email.' }, 409)
  const invitation = await first(
    `INSERT INTO team_invitations (team_id, email, role, token_hash, pending_key, invited_by_user_id, status, delivery_status, expires_at, created_at, updated_at, uuid)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', 'queued', ?, ?, ?, ?)
     RETURNING id, team_id, email, role, status, delivery_status, expires_at, created_at`,
    [teamContext.activeTeam.id, email, role, tokenHash, pendingKey, user.id, expiresAt, now, now, crypto.randomUUID()],
  )
  const appUrl = (process.env.APP_URL || 'https://projectshq.org').replace(/\/$/, '')
  return new Response(JSON.stringify({
    invitation,
    invite_token: rawToken,
    invite_url: `${appUrl}/register?invite=${rawToken}`,
  }), {
    status: 201,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}).rateLimit(30, 'minute')

route.delete('/team/invitations/:invitationId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const teamContext = await resolveUserTeamContext(user.id, request)
  if (!teamContext.activeTeam)
    return jsonResponse({ error: 'Invitation not found' }, 404)
  const workspace = await ensureUserWorkspace(user, request, teamContext)
  if (!await canManageWorkspace(user.id, workspace.id, teamContext.activeTeam.id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const invId = Number(request.params?.invitationId)
  const inv = await first('SELECT id FROM team_invitations WHERE id = ? AND team_id = ?', [invId, teamContext.activeTeam.id])
  if (!inv)
    return jsonResponse({ error: 'Invitation not found' }, 404)
  const now = new Date().toISOString()
  await db.unsafe(
    'UPDATE team_invitations SET status = \'revoked\', pending_key = NULL, revoked_at = ?, updated_at = ? WHERE id = ?',
    [now, now, invId],
  )
  return jsonResponse({ ok: true, id: invId })
})

route.patch('/team/members/:userId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const teamContext = await resolveUserTeamContext(user.id, request)
  if (!teamContext.activeTeam)
    return jsonResponse({ error: 'No active team workspace.' }, 400)
  const workspace = await ensureUserWorkspace(user, request, teamContext)
  if (!await canManageWorkspace(user.id, workspace.id, teamContext.activeTeam.id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const targetUserId = Number(request.params?.userId)
  const member = await first(
    'SELECT * FROM team_members WHERE team_id = ? AND user_id = ? AND status = \'active\' LIMIT 1',
    [teamContext.activeTeam.id, targetUserId],
  )
  if (!member)
    return jsonResponse({ error: 'Team member not found' }, 404)
  const body = await readJsonBody(request)
  const role = String(body.role || '').trim().toLowerCase()
  if (!['owner', 'admin', 'member'].includes(role))
    return invalid('role', 'Role must be owner, admin, or member.')
  const callerRole = teamContext.activeTeam.role
  if ((role === 'owner' || member.role === 'owner') && callerRole !== 'owner')
    return jsonResponse({ error: 'Only a workspace owner can assign or modify the owner role.' }, 403)
  if (member.role === 'owner' && role !== 'owner') {
    const owners = await first<{ n: number }>(
      'SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = \'owner\' AND status = \'active\'',
      [teamContext.activeTeam.id],
    )
    if (Number(owners?.n ?? 0) <= 1)
      return jsonResponse({ error: 'Cannot demote the last workspace owner.' }, 409)
  }
  const now = new Date().toISOString()
  await db.unsafe('UPDATE team_members SET role = ?, updated_at = ? WHERE id = ?', [role, now, member.id])
  return jsonResponse({ ok: true, member: { id: member.id, team_id: member.team_id, user_id: member.user_id, role } })
}).rateLimit(30, 'minute')

route.delete('/team/members/:userId', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const teamContext = await resolveUserTeamContext(user.id, request)
  if (!teamContext.activeTeam)
    return jsonResponse({ error: 'No active team workspace.' }, 400)
  const workspace = await ensureUserWorkspace(user, request, teamContext)
  if (!await canManageWorkspace(user.id, workspace.id, teamContext.activeTeam.id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const targetUserId = Number(request.params?.userId)
  const member = await first(
    'SELECT * FROM team_members WHERE team_id = ? AND user_id = ? AND status = \'active\' LIMIT 1',
    [teamContext.activeTeam.id, targetUserId],
  )
  if (!member)
    return jsonResponse({ error: 'Team member not found' }, 404)
  if (member.role === 'owner' && teamContext.activeTeam.role !== 'owner')
    return jsonResponse({ error: 'Only a workspace owner can remove another owner.' }, 403)
  if (member.role === 'owner') {
    const owners = await first<{ n: number }>(
      'SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = \'owner\' AND status = \'active\'',
      [teamContext.activeTeam.id],
    )
    if (Number(owners?.n ?? 0) <= 1)
      return jsonResponse({ error: 'Cannot remove the last workspace owner.' }, 409)
  }
  const now = new Date().toISOString()
  await db.transaction(async () => {
    await db.unsafe('UPDATE team_members SET status = \'removed\', updated_at = ? WHERE id = ?', [now, member.id])
    const countRow = await first<{ n: number }>('SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND status = \'active\'', [teamContext.activeTeam!.id])
    await db.unsafe('UPDATE teams SET member_count = ?, updated_at = ? WHERE id = ?', [Number(countRow?.n ?? 0), now, teamContext.activeTeam!.id])
  })
  return jsonResponse({ ok: true, user_id: targetUserId })
}).rateLimit(30, 'minute')

route.get('/github/webhooks/deliveries', async (request: any) => {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const workspace = await ensureUserWorkspace(user, request)
  if (!await canManageWorkspace(user.id, workspace.id))
    return jsonResponse({ error: 'Workspace administrator access required.' }, 403)
  const conn = await getWorkspaceConnection(workspace.id)
  if (!conn)
    return jsonResponse({ deliveries: [] })
  const deliveries = await rows<any>(
    'SELECT * FROM github_webhook_deliveries WHERE connection_id = ? ORDER BY id DESC LIMIT 50',
    [conn.id],
  )
  return jsonResponse({ deliveries })
})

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
  const deliveryId = (request.headers.get('x-github-delivery') || '').trim().slice(0, 120)
  const now = new Date().toISOString()
  if (deliveryId) {
    try {
      const existing = await first('SELECT id FROM github_webhook_deliveries WHERE delivery_id = ? LIMIT 1', [deliveryId])
      if (existing)
        return jsonResponse({ ok: true, duplicate: true, delivery_id: deliveryId })
      await db.unsafe(
        'INSERT INTO github_webhook_deliveries (connection_id, delivery_id, event_type, repo_full_name, status, received_at) VALUES (?, ?, ?, ?, ?, ?)',
        [ids[0] ?? null, deliveryId, eventName || 'unknown', fullName || null, 'received', now],
      )
    }
    catch {}
  }
  try {
    const result = await processGitHubWebhook(eventName, payload, ids)
    if (deliveryId) {
      try {
        await db.unsafe(
          'UPDATE github_webhook_deliveries SET status = ?, processed_at = ? WHERE delivery_id = ?',
          [result.handled ? 'processed' : 'ignored', new Date().toISOString(), deliveryId],
        )
      }
      catch {}
    }
    return jsonResponse({ ok: true, ...result })
  }
  catch (err) {
    if (deliveryId) {
      try {
        await db.unsafe(
          'UPDATE github_webhook_deliveries SET status = ?, error = ?, processed_at = ? WHERE delivery_id = ?',
          ['error', err instanceof Error ? err.message.slice(0, 500) : 'webhook_error', new Date().toISOString(), deliveryId],
        )
      }
      catch {}
    }
    throw err
  }
}).parseBody(false).maxBodySize(2 * 1024 * 1024).skipCsrf().rateLimit(120, 'minute')
