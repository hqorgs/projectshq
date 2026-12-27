import { Auth, selectActiveTeam } from '@stacksjs/auth'
import { authCookieToken } from '@stacksjs/auth/cookie'
import { db } from '@stacksjs/database'
import { teamProjects, type TeamProject } from '../../config/projects'

export interface TeamSummary {
  id: number
  name: string
  description: string | null
  role: string
  current: boolean
  memberCount: number
}

export interface TeamMemberSummary {
  id: number
  user_id: number
  name: string
  email: string
  avatar?: string | null
  role: string
  status: string
}

export interface SessionUser {
  selectedTeamId?: number
  id: number
  name: string
  email: string
  avatar?: string | null
}

export interface WorkspaceRow {
  id: number
  name: string
  slug: string
  description: string | null
  accent_color: string
  owner_id: number
  team_id: number | null
  default_github_orgs_json: string | null
  created_at: string
  updated_at: string | null
}

export interface BoardRow {
  member_user_id?: number | null
  id: number
  workspace_id: number
  name: string
  slug: string
  key_prefix: string
  description: string | null
  icon: string
  color: string
  default_view: string
  github_repo_full_name: string | null
  next_card_number: number
  is_archived: number
  position: number
  created_at: string
  updated_at: string | null
}

export type StateCategory = 'triage' | 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled'

export const STATE_CATEGORIES: readonly StateCategory[] = ['triage', 'backlog', 'unstarted', 'started', 'completed', 'canceled']

export interface ColumnRow {
  id: number
  board_id: number
  name: string
  slug: string
  color: string
  position: number
  wip_limit: number | null
  state_category?: StateCategory | null
  github_state_mapping: string
  github_label_mapping: string | null
}

export function inferStateCategory(name: string, ghState?: string | null, explicit?: string | null): StateCategory {
  if (explicit && STATE_CATEGORIES.includes(explicit as StateCategory))
    return explicit as StateCategory
  const lower = String(name || '').toLowerCase()
  if (/cancel|wont|won't|duplicate|archive/.test(lower))
    return 'canceled'
  if (ghState === 'closed' || /done|complete|shipped|closed|resolved/.test(lower))
    return 'completed'
  if (/triage|inbox/.test(lower))
    return 'triage'
  if (/backlog|icebox/.test(lower))
    return 'backlog'
  if (/progress|review|doing|qa|testing|active|working/.test(lower))
    return 'started'
  return 'unstarted'
}

export function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base || 'item'
}

export function deriveKeyPrefix(name: string): string {
  const words = name.replace(/[^a-zA-Z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) {
    const initials = words.map(w => w[0]).join('').toUpperCase().slice(0, 4)
    if (initials.length >= 2)
      return initials
  }
  const clean = name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4)
  return clean || 'PRJ'
}

/** A derived prefix nobody else in the workspace uses, so PR-1 names one card and not two. */
export async function availableKeyPrefix(workspaceId: number, wanted: string): Promise<string> {
  const used = new Set(((await db.unsafe('SELECT UPPER(key_prefix) AS prefix FROM boards WHERE workspace_id = ?', [workspaceId])) as unknown as Array<{ prefix: string }>).map(row => row.prefix))
  const base = wanted.toUpperCase()
  let prefix = base
  for (let n = 2; used.has(prefix); n++)
    prefix = `${base.slice(0, 8 - String(n).length)}${n}`
  return prefix
}

const requestUserCache = new WeakMap<object, Promise<SessionUser | null>>()

/** Resolve the authenticated user from a session token string. */
export async function sessionUser(token: string | null | undefined): Promise<SessionUser | null> {
  const raw = String(token ?? '').trim()
  if (!raw)
    return null
  try {
    const user = await Auth.getUserFromToken(raw)
    if (!user)
      return null
    const id = Number((user as any).id)
    if (!Number.isFinite(id) || id <= 0)
      return null
    return {
      id,
      name: String((user as any).name || (user as any).email || 'User'),
      email: String((user as any).email || ''),
      avatar: (user as any).avatar ? String((user as any).avatar) : null,
    }
  }
  catch {
    return null
  }
}

function requestedTeam(request: any): number | undefined {
  const headers = request?.headers
  let value = headers?.get?.('x-projectshq-team') ?? headers?.['x-projectshq-team']
  if (value == null && typeof request?.url === 'string' && request.url.includes('team=')) {
    try {
      const parsed = new URL(request.url, 'http://localhost')
      if (parsed.pathname.endsWith('/events/stream'))
        value = parsed.searchParams.get('team') ?? undefined
    }
    catch {}
  }
  if (value == null)
    return undefined
  return /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : 0
}

/** Extract bearer or HttpOnly auth-token cookie from a Request or Stacks EnhancedRequest. */
export async function currentUser(request: any): Promise<SessionUser | null> {
  if (request && typeof request === 'object') {
    const cached = requestUserCache.get(request)
    if (cached)
      return cached
  }
  const resolve = (async (): Promise<SessionUser | null> => {
    const user = await authenticatedUser(request)
    const selectedTeamId = requestedTeam(request)
    if (!user || selectedTeamId === undefined)
      return user
    // An explicit scope must never fall back to the first team after removal.
    if (!selectedTeamId)
      return null
    const membership = await db.unsafe(`SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id
      WHERE tm.user_id = ? AND t.id = ? AND tm.status = 'active' AND t.status = 'active'`,
    [user.id, selectedTeamId]) as unknown as unknown[]
    return membership.length ? { ...user, selectedTeamId } : null
  })()
  if (request && typeof request === 'object')
    requestUserCache.set(request, resolve)
  return resolve
}

async function authenticatedUser(request: any): Promise<SessionUser | null> {
  const headers = request?.headers
  const authHeader = typeof headers?.get === 'function'
    ? headers.get('authorization')
    : (headers?.authorization || headers?.Authorization || '')
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return sessionUser(authHeader.slice(7).trim())
  }

  let cookieToken = ''
  try {
    cookieToken = authCookieToken(request) || ''
  }
  catch {
    cookieToken = ''
  }

  if (!cookieToken) {
    const cookieHeader = typeof headers?.get === 'function'
      ? headers.get('cookie')
      : (headers?.cookie || '')
    if (typeof cookieHeader === 'string') {
      const match = cookieHeader.match(/(?:^|;\s*)auth-token=([^;]+)/)
      if (match?.[1]) {
        try {
          cookieToken = decodeURIComponent(match[1])
        }
        catch {
          // A malformed cookie is no session, not a server error.
        }
      }
    }
  }

  return sessionUser(cookieToken)
}

/** Create default 5 Kanban columns for a board (compatible with Trello/Jira workflows and GitHub sync). */
export async function createDefaultColumns(boardId: number): Promise<ColumnRow[]> {
  const defs: Array<{
    name: string
    slug: string
    color: string
    position: number
    wip_limit: number | null
    state_category: StateCategory
    github_state_mapping: string
    github_label_mapping: string | null
  }> = [
    { name: 'Backlog', slug: 'backlog', color: '#64748b', position: 0, wip_limit: null, state_category: 'backlog', github_state_mapping: 'open', github_label_mapping: 'backlog' },
    { name: 'To Do', slug: 'to-do', color: '#3b82f6', position: 1, wip_limit: null, state_category: 'unstarted', github_state_mapping: 'open', github_label_mapping: null },
    { name: 'In Progress', slug: 'in-progress', color: '#f59e0b', position: 2, wip_limit: 5, state_category: 'started', github_state_mapping: 'open', github_label_mapping: 'in-progress' },
    { name: 'In Review', slug: 'in-review', color: '#8b5cf6', position: 3, wip_limit: 4, state_category: 'started', github_state_mapping: 'open', github_label_mapping: 'in-review' },
    { name: 'Done', slug: 'done', color: '#10b981', position: 4, wip_limit: null, state_category: 'completed', github_state_mapping: 'closed', github_label_mapping: null },
  ]

  const now = new Date().toISOString()
  const placeholders = defs.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')
  const values: unknown[] = []
  for (const col of defs)
    values.push(boardId, col.name, col.slug, col.color, col.position, col.wip_limit, col.state_category, col.github_state_mapping, col.github_label_mapping, now, now)

  return ((await db.unsafe(
    `INSERT INTO board_columns (board_id, name, slug, color, position, wip_limit, state_category, github_state_mapping, github_label_mapping, created_at, updated_at)
     VALUES ${placeholders} RETURNING *`,
    values,
  )) as unknown as ColumnRow[]) ?? []
}

function readActiveTeamCookie(request?: any): number | null {
  if (!request)
    return null
  try {
    const fromCookies = typeof request?.cookies?.get === 'function' ? request.cookies.get('active_team') : null
    if (fromCookies) {
      const n = Number(fromCookies)
      if (Number.isFinite(n) && n > 0)
        return n
    }
    const headers = request?.headers
    const rawCookie = typeof headers?.get === 'function' ? headers.get('cookie') : (headers?.cookie || '')
    if (typeof rawCookie === 'string') {
      const match = rawCookie.match(/(?:^|;\s*)active_team=([^;]+)/)
      if (match?.[1]) {
        const n = Number(decodeURIComponent(match[1]))
        if (Number.isFinite(n) && n > 0)
          return n
      }
    }
  }
  catch {}
  return null
}

const requestTeamContextCache = new WeakMap<object, Map<number, Promise<{
  activeTeam: (TeamSummary & { members: TeamMemberSummary[] }) | null
  teams: TeamSummary[]
}>>>()

/** Resolve all active Stacks teams for a user and the active team context. */
export async function resolveUserTeamContext(userId: number, request?: any): Promise<{
  activeTeam: (TeamSummary & { members: TeamMemberSummary[] }) | null
  teams: TeamSummary[]
}> {
  if (request && typeof request === 'object') {
    const byUser = requestTeamContextCache.get(request)
    const cached = byUser?.get(userId)
    if (cached)
      return cached
  }
  const run = (async () => {
    const rows = ((await db.unsafe(
      `SELECT tm.team_id, tm.role, t.name, t.description, t.member_count
         FROM team_members tm
         JOIN teams t ON t.id = tm.team_id
        WHERE tm.user_id = ? AND tm.status = 'active' AND t.status = 'active'
        ORDER BY t.id ASC`,
      [userId],
    )) as unknown as Array<{ team_id: number, role: string, name: string, description: string | null, member_count: number }>) ?? []

    const selected = requestedTeam(request)
    if (selected !== undefined && !rows.some(row => Number(row.team_id) === selected))
      throw new Error('Selected team is no longer available.')
    if (rows.length === 0)
      return { activeTeam: null, teams: [] }

    const picked = selectActiveTeam({
      memberships: rows.map(r => ({ team_id: Number(r.team_id), role: r.role || 'member' })),
      activeTeamId: selected ?? readActiveTeamCookie(request),
    })

    const teams: TeamSummary[] = rows.map(r => ({
      id: Number(r.team_id),
      name: String(r.name),
      description: r.description ?? null,
      role: String(r.role || 'member'),
      current: Number(r.team_id) === picked.teamId,
      memberCount: Number(r.member_count || 0),
    }))

    const current = teams.find(t => t.current) ?? teams[0] ?? null
    if (!current)
      return { activeTeam: null, teams }

    const members = ((await db.unsafe(
        `SELECT tm.id, tm.user_id, u.name, u.email,
                COALESCE(NULLIF(u.avatar, ''), (
                  SELECT gc.account_avatar
                    FROM github_connections gc JOIN workspaces gw ON gw.id = gc.workspace_id
                   WHERE gw.team_id = tm.team_id AND gc.user_id = u.id AND gc.account_avatar IS NOT NULL AND gc.account_avatar != ''
                   ORDER BY gc.id DESC
                   LIMIT 1
                )) AS avatar,
                tm.role, tm.status
           FROM team_members tm
           JOIN users u ON u.id = tm.user_id
          WHERE tm.team_id = ? AND tm.status = 'active'
          ORDER BY CASE tm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.name ASC`,
        [current.id],
    )) as unknown as TeamMemberSummary[]) ?? []
    return {
      activeTeam: { ...current, memberCount: members.length || current.memberCount, members },
      teams,
    }
  })()
  if (request && typeof request === 'object') {
    let byUser = requestTeamContextCache.get(request)
    if (!byUser) {
      byUser = new Map()
      requestTeamContextCache.set(request, byUser)
    }
    byUser.set(userId, run)
  }
  return run
}

export type TeamContext = Awaited<ReturnType<typeof resolveUserTeamContext>>

export async function ensureUserWorkspace(user: SessionUser, request?: any, resolved?: TeamContext): Promise<WorkspaceRow> {
  const { activeTeam } = resolved ?? await resolveUserTeamContext(user.id, request)
  const lookup = async () => {
    const rows = await db.unsafe(
      activeTeam ? 'SELECT * FROM workspaces WHERE team_id = ?' : 'SELECT * FROM workspaces WHERE team_id IS NULL AND owner_id = ?',
      [activeTeam?.id ?? user.id],
    ) as unknown as WorkspaceRow[]
    return rows[0]
  }
  const workspace = await lookup()
  if (workspace) {
    if (activeTeam) {
      const projects = teamProjects(activeTeam.id)
      if (projects.length) {
        const rows = await db.unsafe('SELECT slug FROM boards WHERE workspace_id = ?', [workspace.id]) as unknown as { slug: string }[]
        const existing = new Set(rows.map(row => row.slug))
        const missing = projects.filter(project => !existing.has(project.slug))
        if (missing.length)
          await db.transaction(() => addProjects(workspace.id, missing))
      }
    }
    return workspace
  }
  return db.transaction(async () => {
    const existing = await lookup()
    return existing ?? seedWorkspace(user, activeTeam)
  })
}

// Run within the same transaction as column creation. Never overwrite a
// renamed or archived project when another process has already created it.
async function addProjects(workspaceId: number, projects: TeamProject[]) {
  for (const project of projects) {
    const inserted = await db.unsafe(`INSERT INTO boards
      (workspace_id, name, slug, key_prefix, description, icon, color, default_view, next_card_number, is_archived, position, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'i-hugeicons-kanban', ?, 'board', 1, 0,
        (SELECT COALESCE(MAX(position), -1) + 1 FROM boards WHERE workspace_id = ?), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT(workspace_id, slug) DO NOTHING RETURNING id`,
    [workspaceId, project.name.trim(), project.slug, project.keyPrefix, project.description ?? null, project.color ?? '#4a52d6', workspaceId]) as unknown as { id: number }[]
    if (inserted[0])
      await createDefaultColumns(inserted[0].id)
  }
}

async function seedWorkspace(user: SessionUser, activeTeam: TeamContext['activeTeam']): Promise<WorkspaceRow> {
  const now = new Date().toISOString()
  const baseSlug = activeTeam
    ? `${slugify(activeTeam.name)}-team-${activeTeam.id}`
    : `${slugify(user.name.split(' ')[0] || 'hq')}-workspace-${user.id}`
  const wsName = activeTeam ? activeTeam.name : 'HQ Engineering'
  // An older release may have transferred this slug to a team the user left.
  // Allocate a fresh identity without changing or reading back that team's data.
  let created: WorkspaceRow | undefined
  for (let attempt = 1; !created; attempt++) {
    const suffix = attempt === 1 ? '' : '-' + attempt
    const slug = baseSlug.slice(0, 120 - suffix.length) + suffix
    const inserted = await db.unsafe(
      `INSERT INTO workspaces (name, slug, description, accent_color, owner_id, team_id, default_github_orgs_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(slug) DO NOTHING RETURNING *`,
      [wsName, slug, 'Primary workspace for boards, sprints, and synced GitHub repositories.', '#2563eb', user.id, activeTeam?.id ?? null, '[]', now, now],
    ) as unknown as WorkspaceRow[]
    created = inserted[0]
  }

  const projects = activeTeam ? teamProjects(activeTeam.id) : []
  if (projects.length) {
    await addProjects(created.id, projects)
    return created
  }

  // Seed starter board + columns + active sprint + starter cards
  await db.unsafe(
    `INSERT INTO boards (workspace_id, name, slug, key_prefix, description, icon, color, default_view, github_repo_full_name, next_card_number, is_archived, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [created.id, 'Product Roadmap', 'product-roadmap', 'PHQ', 'Track features, bugs, sprints, and synced GitHub issues in one place.', 'i-hugeicons-kanban', '#2563eb', 'board', null, 5, 0, 0, now, now],
  )

  const board = ((await db.unsafe(
    'SELECT * FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1',
    [created.id, 'product-roadmap'],
  )) as unknown as BoardRow[])[0]
  if (!board)
    throw new Error('Failed to create starter board')

  const cols = await createDefaultColumns(board.id)
  const fallbackColId = cols[0]?.id
  if (!fallbackColId)
    throw new Error('Failed to create starter columns')
  const colBySlug = new Map(cols.map(c => [c.slug, c.id]))

  const startDate = now.slice(0, 10)
  const endDate = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10)
  await db.unsafe(
    `INSERT INTO sprints (board_id, name, goal, status, start_date, end_date, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [board.id, 'Cycle 01', 'Connect GitHub repositories, ship core boards, and establish triage velocity.', 'active', startDate, endDate, now, now],
  )
  const sprint = ((await db.unsafe(
    'SELECT id FROM sprints WHERE board_id = ? ORDER BY id DESC LIMIT 1',
    [board.id],
  )) as unknown as Array<{ id: number }>)[0]

  const starterCards = [
    {
      col: 'to-do',
      key: 'PHQ-1',
      title: 'Connect GitHub account and auto-sync all repositories',
      description: 'Open the GitHub Sync section in the sidebar to connect your token, discover personal and org repos, and sync open issues automatically.',
      priority: 'high',
      type: 'feature',
      points: 3,
      due: new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10),
      labels: JSON.stringify([{ name: 'github', color: '#2563eb' }, { name: 'onboarding', color: '#0d9488' }]),
    },
    {
      col: 'in-progress',
      key: 'PHQ-2',
      title: 'Organize active sprint priorities across columns',
      description: 'Drag cards between columns to update status, set WIP limits, and track sprint velocity in real time.',
      priority: 'medium',
      type: 'task',
      points: 2,
      due: new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10),
      labels: JSON.stringify([{ name: 'workflow', color: '#7c3aed' }]),
    },
    {
      col: 'in-review',
      key: 'PHQ-3',
      title: 'Verify two-way issue posting and comment sync',
      description: 'Create a card with "Post to GitHub" enabled or move a synced card into Done to close the GitHub issue automatically.',
      priority: 'urgent',
      type: 'bug',
      points: 5,
      due: new Date(Date.now() + 1 * 86400_000).toISOString().slice(0, 10),
      labels: JSON.stringify([{ name: 'sync', color: '#e11d48' }, { name: 'qa', color: '#f59e0b' }]),
    },
    {
      col: 'done',
      key: 'PHQ-4',
      title: 'Provision local SQLite database with Stacks models',
      description: 'All workspace boards, sprints, cards, checklists, comments, and GitHub connections persist locally via Stacks ORM.',
      priority: 'low',
      type: 'epic',
      points: 3,
      due: startDate,
      labels: JSON.stringify([{ name: 'stacks', color: '#10b981' }]),
    },
  ]

  for (const [i, c] of starterCards.entries()) {
    const colId = colBySlug.get(c.col) ?? fallbackColId
    const completedAt = c.col === 'done' ? now : null
    await db.unsafe(
      `INSERT INTO cards (board_id, column_id, sprint_id, card_key, title, description, priority, card_type, position, story_points, due_date, assignee_name, assignee_user_id, labels_json, completed_at, is_archived, github_is_pr, github_sync_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'local', ?, ?)`,
      [board.id, colId, sprint?.id ?? null, c.key, c.title, c.description, c.priority, c.type, i, c.points, c.due, user.name, user.id, c.labels, completedAt, now, now],
    )
  }

  await recordActivity({
    workspaceId: created.id,
    boardId: board.id,
    actorUserId: user.id,
    actorName: user.name,
    action: 'workspace.created',
    summary: `Created workspace ${wsName} with Product Roadmap board.`,
  })

  return created
}

export async function recordActivity(input: {
  workspaceId: number
  boardId?: number | null
  cardId?: number | null
  actorUserId?: number | null
  actorName: string
  action: string
  summary: string
  metadata?: Record<string, unknown>
}): Promise<void> {
  const now = new Date().toISOString()
  try {
    await db.unsafe(
      `INSERT INTO activity_logs (workspace_id, board_id, card_id, actor_user_id, actor_name, action, summary, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.workspaceId,
        input.boardId ?? null,
        input.cardId ?? null,
        input.actorUserId ?? null,
        input.actorName,
        input.action,
        input.summary.slice(0, 500),
        JSON.stringify(input.metadata ?? {}),
        now,
        now,
      ],
    )
  }
  catch {
    await db.unsafe(
      `INSERT INTO activity_logs (workspace_id, board_id, card_id, actor_name, action, summary, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.workspaceId,
        input.boardId ?? null,
        input.cardId ?? null,
        input.actorName,
        input.action,
        input.summary.slice(0, 500),
        JSON.stringify(input.metadata ?? {}),
        now,
        now,
      ],
    )
  }
}

export function isCompletedColumn(col?: { state_category?: string | null, github_state_mapping?: string | null } | null): boolean {
  if (!col)
    return false
  if (col.state_category)
    return col.state_category === 'completed'
  return col.github_state_mapping === 'closed'
}

export function isClosedColumn(col?: { state_category?: string | null, github_state_mapping?: string | null } | null): boolean {
  if (!col)
    return false
  if (col.state_category)
    return col.state_category === 'completed' || col.state_category === 'canceled'
  return col.github_state_mapping === 'closed'
}

export function resolveCompletedAt(
  destCol: { state_category?: string | null, github_state_mapping?: string | null } | null | undefined,
  existingCompletedAt: string | null | undefined,
  now: string,
  preferredCompletedAt?: string | null,
): string | null {
  if (isCompletedColumn(destCol))
    return existingCompletedAt || preferredCompletedAt || now
  return null
}

// Aliased as w in each resource query. Team ownership is never a membership shortcut.
const workspaceAccess = `(
  (w.team_id IS NULL AND w.owner_id = ?)
  OR EXISTS (
    SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id
    WHERE tm.team_id = w.team_id AND tm.user_id = ?
      AND tm.status = 'active' AND t.status = 'active'
  )
) AND (? IS NULL OR w.team_id = ?)`

export async function hasWorkspaceAccess(user: number | SessionUser, workspaceId: number): Promise<boolean> {
  const found = await db.unsafe(
    `SELECT 1 FROM workspaces w WHERE w.id = ? AND ${workspaceAccess} LIMIT 1`,
    [workspaceId, ...accessBindings(user)],
  ) as unknown as unknown[]
  return found.length > 0
}

export async function canManageWorkspace(userId: number, workspaceId: number, selectedTeamId?: number | null): Promise<boolean> {
  const team = selectedTeamId ?? null
  const rows = await db.unsafe(`SELECT 1 FROM workspaces w
    WHERE w.id = ? AND (? IS NULL OR w.team_id = ?)
      AND ((w.team_id IS NULL AND w.owner_id = ?) OR EXISTS (
        SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id
        WHERE t.id = w.team_id AND tm.user_id = ? AND tm.role IN ('owner','admin')
          AND tm.status = 'active' AND t.status = 'active'
      ))`, [workspaceId, team, team, userId, userId]) as unknown as unknown[]
  return rows.length > 0
}

// A selected team also constrains lookups by resource ID, even for users
// with active memberships on both sides of a stale link or bulk selection.
function accessBindings(user: number | SessionUser) {
  const id = typeof user === 'number' ? user : user.id
  const team = typeof user === 'number' ? null : user.selectedTeamId ?? null
  return [id, id, team, team]
}

export async function findOwnedBoard(user: number | SessionUser, boardId: number): Promise<(BoardRow & { workspace_owner_id: number }) | null> {
  const rows = (await db.unsafe(
    `SELECT b.*, w.owner_id AS workspace_owner_id
       FROM boards b
       JOIN workspaces w ON w.id = b.workspace_id
      WHERE b.id = ?
        AND b.is_archived = 0 AND ${workspaceAccess}
      LIMIT 1`,
    [boardId, ...accessBindings(user)],
  )) as unknown as Array<BoardRow & { workspace_owner_id: number }>
  return rows?.[0] ?? null
}

export async function findOwnedCard(user: number | SessionUser, cardId: number): Promise<any | null> {
  const rows = (await db.unsafe(
    `SELECT c.*, b.workspace_id, b.github_repo_full_name AS board_github_repo
       FROM cards c
       JOIN boards b ON b.id = c.board_id
       JOIN workspaces w ON w.id = b.workspace_id
      WHERE c.id = ?
        AND b.is_archived = 0 AND ${workspaceAccess}
      LIMIT 1`,
    [cardId, ...accessBindings(user)],
  )) as unknown as any[]
  return rows?.[0] ?? null
}

export async function findOwnedColumn(user: number | SessionUser, columnId: number): Promise<any | null> {
  const rows = (await db.unsafe(
    `SELECT col.*
       FROM board_columns col
       JOIN boards b ON b.id = col.board_id
       JOIN workspaces w ON w.id = b.workspace_id
      WHERE col.id = ?
        AND b.is_archived = 0 AND ${workspaceAccess}
      LIMIT 1`,
    [columnId, ...accessBindings(user)],
  )) as unknown as any[]
  return rows?.[0] ?? null
}

export async function findOwnedChecklistItem(user: number | SessionUser, itemId: number): Promise<any | null> {
  const rows = (await db.unsafe(
    `SELECT cl.*
       FROM card_checklists cl
       JOIN cards c ON c.id = cl.card_id
       JOIN boards b ON b.id = c.board_id
       JOIN workspaces w ON w.id = b.workspace_id
      WHERE cl.id = ?
        AND b.is_archived = 0 AND ${workspaceAccess}
      LIMIT 1`,
    [itemId, ...accessBindings(user)],
  )) as unknown as any[]
  return rows?.[0] ?? null
}

export async function findOwnedSprint(user: number | SessionUser, sprintId: number): Promise<any | null> {
  const rows = (await db.unsafe(
    `SELECT s.*, b.workspace_id
       FROM sprints s
       JOIN boards b ON b.id = s.board_id
       JOIN workspaces w ON w.id = b.workspace_id
      WHERE s.id = ?
        AND b.is_archived = 0 AND ${workspaceAccess}
      LIMIT 1`,
    [sprintId, ...accessBindings(user)],
  )) as unknown as any[]
  return rows?.[0] ?? null
}

const MEMBER_BOARD_COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6', '#f43f5e']

export function memberBoardSlug(userId: number): string {
  return `member-${Number(userId)}`
}

export function ensureTeamMemberBoard(workspaceId: number, member: { user_id: number, name: string, email?: string }, colorIndex = 0) {
  return db.transaction(() => provisionMemberBoard(workspaceId, member, colorIndex))
}

async function provisionMemberBoard(
  workspaceId: number,
  member: { user_id: number, name: string, email?: string },
  colorIndex = 0,
): Promise<{ board: BoardRow, columns: ColumnRow[], created: boolean }> {
  const targetSlug = memberBoardSlug(member.user_id)
  const displayName = String(member.name || member.email || `Member ${member.user_id}`).trim()
  const boardName = `${displayName}'s Board`.slice(0, 120)

  const existing = ((await db.unsafe(
    'SELECT * FROM boards WHERE workspace_id = ? AND member_user_id = ?',
    [workspaceId, member.user_id],
  )) as unknown as BoardRow[])[0]

  if (existing) {
    if (existing.is_archived) {
      await db.unsafe('UPDATE boards SET is_archived = 0, updated_at = ? WHERE id = ?', [new Date().toISOString(), existing.id])
      existing.is_archived = 0
    }
    const columns = ((await db.unsafe(
      'SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC',
      [existing.id],
    )) as unknown as ColumnRow[]) ?? []
    return { board: existing, columns, created: false }
  }

  const now = new Date().toISOString()
  const keyPrefix = await availableKeyPrefix(workspaceId, deriveKeyPrefix(displayName).slice(0, 6) || `M${member.user_id}`)
  const color = MEMBER_BOARD_COLORS[Math.abs(colorIndex) % MEMBER_BOARD_COLORS.length] || '#6366f1'
  const posRow = ((await db.unsafe(
    'SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM boards WHERE workspace_id = ?',
    [workspaceId],
  )) as unknown as Array<{ pos: number }>)[0]

  await db.unsafe(
    `INSERT INTO boards (workspace_id, member_user_id, name, slug, key_prefix, description, icon, color, default_view, github_repo_full_name, next_card_number, is_archived, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'board', NULL, 1, 0, ?, ?, ?)`,
    [
      workspaceId,
      member.user_id,
      boardName,
      targetSlug,
      keyPrefix,
      `Personal team board for ${displayName}.`,
      'i-hugeicons-user',
      color,
      Number(posRow?.pos ?? 0),
      now,
      now,
    ],
  )

  const created = ((await db.unsafe(
    'SELECT * FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1',
    [workspaceId, targetSlug],
  )) as unknown as BoardRow[])[0]
  if (!created)
    throw new Error(`Failed to create personal board for ${displayName}`)
  const columns = await createDefaultColumns(created.id)
  return { board: created, columns, created: true }
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

export async function readJsonBody(request: any): Promise<Record<string, any>> {
  if (request?.jsonBody && typeof request.jsonBody === 'object')
    return request.jsonBody as Record<string, any>
  if (typeof request?.json === 'function') {
    try {
      const parsed = await request.json()
      return parsed && typeof parsed === 'object' ? parsed : {}
    }
    catch {
      return {}
    }
  }
  return {}
}
