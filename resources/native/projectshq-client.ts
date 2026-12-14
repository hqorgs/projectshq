import {
  notifyOtherWindows,
  openExternalUrl,
  openNativeSettingsWindow,
  readCraftStorage,
  triggerHaptic,
  writeCraftStorage,
} from './desktop-sync'

export { openExternalUrl, triggerHaptic }

export const DEFAULT_PROJECTSHQ_URL = 'https://projectshq.org'
const PROFILES_KEY = 'projectshq.native.profiles.v1'
const CACHE_PREFIX = 'projectshq.native.cache.v1.'

export type CardPriority = 'urgent' | 'high' | 'medium' | 'low'
export type CardType = 'task' | 'bug' | 'feature' | 'chore'
export type CardSortMode = 'position' | 'priority' | 'updated' | 'points' | 'due'

export interface ProjectsProfile {
  id: string
  name: string
  url: string
  email: string
  userName?: string
  workspaceName?: string
  token: string
  refreshToken?: string
  activeBoardId?: number
  createdAt: string
}

export interface ProfileStore {
  activeId: string
  profiles: ProjectsProfile[]
}

export interface ProjectsWorkspaceSummary {
  id: number
  name: string
  slug: string
  description?: string | null
  accent_color?: string | null
}

export interface ProjectsBoard {
  id: number
  workspace_id: number
  name: string
  slug: string
  key_prefix: string
  description?: string | null
  accent_color?: string | null
  view_mode?: string | null
  github_repo_full_name?: string | null
  card_count?: number
  open_count?: number
}

export interface ProjectsColumn {
  id: number
  board_id: number
  name: string
  slug: string
  color?: string | null
  position: number
  wip_limit?: number | null
  github_state_mapping?: 'open' | 'closed' | string | null
  github_label?: string | null
}

export interface ProjectsSprint {
  id: number
  board_id: number
  name: string
  goal?: string | null
  status: 'planned' | 'active' | 'completed' | string
  starts_at?: string | null
  ends_at?: string | null
  completed_at?: string | null
}

export interface ProjectsCard {
  id: number
  board_id: number
  column_id: number
  sprint_id?: number | null
  card_key: string
  title: string
  description?: string | null
  priority: CardPriority | string
  card_type: CardType | string
  story_points?: number | null
  assignee_name?: string | null
  due_date?: string | null
  position: number
  labels?: string[]
  is_archived?: boolean
  github_repo?: string | null
  github_issue_number?: number | null
  github_issue_url?: string | null
  github_state?: string | null
  github_is_pr?: boolean
  checklist_total?: number
  checklist_done?: number
  comment_count?: number
  created_at?: string | null
  updated_at?: string | null
}

export interface ProjectsChecklistItem {
  id: number
  card_id: number
  title: string
  is_completed: boolean | number
  position: number
}

export interface ProjectsComment {
  id: number
  card_id: number
  author_name: string
  body: string
  github_comment_id?: number | null
  created_at?: string | null
}

export interface ProjectsActivity {
  id: number
  actor_name: string
  action: string
  subject: string
  details?: string | null
  created_at?: string | null
}

export interface ProjectsGitHubRepo {
  id: number
  connection_id: number
  owner: string
  name: string
  full_name: string
  description?: string | null
  is_private?: boolean | number
  open_issues_count?: number
  sync_enabled: boolean | number
  auto_create_board: boolean | number
  board_id?: number | null
  last_synced_at?: string | null
  last_sync_status?: string | null
  last_sync_error?: string | null
}

export interface ProjectsGitHubStatus {
  connected: boolean
  id?: number
  account_login?: string
  account_avatar?: string | null
  token_preview?: string
  token_scopes?: string | null
  watched_orgs?: string[]
  auto_sync_enabled?: boolean
  auto_push_enabled?: boolean
  sync_prs?: boolean
  last_synced_at?: string | null
  last_sync_status?: string | null
  last_sync_summary?: string | null
  has_env_token?: boolean
  repos: ProjectsGitHubRepo[]
}

export interface ProjectsWorkspaceStats {
  totalCards: number
  doneCards: number
  openCards: number
  inProgressCards: number
  urgentOpen: number
  githubSyncedCards: number
  syncedReposCount: number
  totalReposCount: number
}

export interface WorkspaceBootstrap {
  user: { id: number, name: string, email: string }
  workspace: ProjectsWorkspaceSummary
  team?: {
    id: number
    name: string
    description?: string | null
    role: string
    memberCount: number
    members: Array<{ id: number, user_id: number, name: string, email: string, role: string, status: string }>
  } | null
  teams?: Array<{ id: number, name: string, role: string, current: boolean, memberCount: number }>
  boards: ProjectsBoard[]
  activities: ProjectsActivity[]
  stats: ProjectsWorkspaceStats
  priorityBreakdown: Array<{ priority: string, count: number }>
  github: ProjectsGitHubStatus
  fetchedAt: string
}

export interface BoardSnapshot {
  board: ProjectsBoard
  columns: ProjectsColumn[]
  cards: ProjectsCard[]
  sprints: ProjectsSprint[]
  fetchedAt: string
}

export interface CardDetailPayload {
  card: ProjectsCard
  checklists: ProjectsChecklistItem[]
  comments: ProjectsComment[]
}

export interface CardFilterOptions {
  query?: string
  priority?: string
  cardType?: string
  columnId?: number | null
  sprintId?: number | 'backlog' | null
  githubOnly?: boolean
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = String(raw || '').trim()
  if (!trimmed)
    return DEFAULT_PROJECTSHQ_URL
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  return withScheme.replace(/\/+$/, '')
}

export function readEventText(event: unknown): string {
  if (typeof event === 'string')
    return event
  if (!event || typeof event !== 'object')
    return ''
  const e = event as Record<string, any>
  if (typeof e.value === 'string')
    return e.value
  if (typeof e.text === 'string')
    return e.text
  if (typeof e.detail?.value === 'string')
    return e.detail.value
  if (typeof e.target?.value === 'string')
    return e.target.value
  if (typeof e.nativeEvent?.text === 'string')
    return e.nativeEvent.text
  return ''
}

export function maskToken(token: string | null | undefined): string {
  const clean = String(token || '').trim()
  if (!clean)
    return 'Not set'
  if (clean.length <= 10)
    return `${clean.slice(0, 3)}***`
  return `${clean.slice(0, 6)}...${clean.slice(-4)}`
}

export function formatCount(value: number | null | undefined): string {
  const n = Number(value || 0)
  if (!Number.isFinite(n))
    return '0'
  if (n >= 1_000_000)
    return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 10_000)
    return `${Math.round(n / 1000)}k`
  if (n >= 1000)
    return `${(n / 1000).toFixed(1)}k`
  return String(Math.round(n))
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso)
    return ''
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts))
    return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 45)
    return 'just now'
  if (diffSec < 3600)
    return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400)
    return `${Math.floor(diffSec / 3600)}h ago`
  if (diffSec < 86400 * 30)
    return `${Math.floor(diffSec / 86400)}d ago`
  return new Date(ts).toLocaleDateString()
}

export function priorityRank(priority: string | null | undefined): number {
  switch (String(priority || '').toLowerCase()) {
    case 'urgent':
      return 0
    case 'high':
      return 1
    case 'medium':
      return 2
    case 'low':
      return 3
    default:
      return 4
  }
}

export function priorityTone(priority: string | null | undefined): { bg: string, fg: string, label: string } {
  switch (String(priority || '').toLowerCase()) {
    case 'urgent':
      return { bg: '#ef444424', fg: '#ef4444', label: 'Urgent' }
    case 'high':
      return { bg: '#f9731624', fg: '#f97316', label: 'High' }
    case 'low':
      return { bg: '#64748b24', fg: '#64748b', label: 'Low' }
    default:
      return { bg: '#403D6E28', fg: '#826897', label: 'Medium' }
  }
}

export function cardTypeLabel(type: string | null | undefined): string {
  switch (String(type || '').toLowerCase()) {
    case 'bug':
      return 'Bug'
    case 'feature':
      return 'Feature'
    case 'chore':
      return 'Chore'
    default:
      return 'Task'
  }
}

export function filterCards(cards: readonly ProjectsCard[], opts: CardFilterOptions): ProjectsCard[] {
  const rawQuery = String(opts.query || '').trim().toLowerCase()
  const tokens = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : []
  const priorityFilter = String(opts.priority || 'all').toLowerCase()
  const typeFilter = String(opts.cardType || 'all').toLowerCase()

  return cards.filter((card) => {
    if (card.is_archived)
      return false
    if (opts.columnId != null && Number(card.column_id) !== Number(opts.columnId))
      return false
    if (opts.sprintId === 'backlog' && card.sprint_id != null)
      return false
    if (typeof opts.sprintId === 'number' && Number(card.sprint_id) !== opts.sprintId)
      return false
    if (opts.githubOnly && !card.github_issue_number)
      return false
    if (priorityFilter !== 'all' && String(card.priority || 'medium').toLowerCase() !== priorityFilter)
      return false
    if (typeFilter !== 'all' && String(card.card_type || 'task').toLowerCase() !== typeFilter)
      return false

    if (tokens.length > 0) {
      const hay = [
        card.card_key,
        card.title,
        card.description || '',
        card.github_repo || '',
        card.github_issue_number ? `#${card.github_issue_number}` : '',
        card.assignee_name || '',
        ...(Array.isArray(card.labels) ? card.labels : []),
      ].join(' ').toLowerCase()

      for (const tok of tokens) {
        if (tok === 'is:github' || tok === 'has:github') {
          if (!card.github_issue_number)
            return false
          continue
        }
        if (tok === 'is:local') {
          if (card.github_issue_number)
            return false
          continue
        }
        if (tok.startsWith('priority:')) {
          const want = tok.slice('priority:'.length)
          if (String(card.priority || '').toLowerCase() !== want)
            return false
          continue
        }
        if (tok.startsWith('type:')) {
          const want = tok.slice('type:'.length)
          if (String(card.card_type || '').toLowerCase() !== want)
            return false
          continue
        }
        if (!hay.includes(tok))
          return false
      }
    }
    return true
  })
}

export function sortCards(cards: readonly ProjectsCard[], mode: CardSortMode = 'position'): ProjectsCard[] {
  const list = [...cards]
  list.sort((a, b) => {
    if (mode === 'priority') {
      const diff = priorityRank(a.priority) - priorityRank(b.priority)
      return diff !== 0 ? diff : (Number(a.position || 0) - Number(b.position || 0))
    }
    if (mode === 'points') {
      const diff = Number(b.story_points || 0) - Number(a.story_points || 0)
      return diff !== 0 ? diff : priorityRank(a.priority) - priorityRank(b.priority)
    }
    if (mode === 'due') {
      const ta = a.due_date ? Date.parse(a.due_date) : Number.MAX_SAFE_INTEGER
      const tb = b.due_date ? Date.parse(b.due_date) : Number.MAX_SAFE_INTEGER
      return ta - tb
    }
    if (mode === 'updated') {
      const ta = Date.parse(a.updated_at || a.created_at || '') || 0
      const tb = Date.parse(b.updated_at || b.created_at || '') || 0
      return tb - ta
    }
    const posDiff = Number(a.position || 0) - Number(b.position || 0)
    return posDiff !== 0 ? posDiff : Number(b.id) - Number(a.id)
  })
  return list
}

export function computeBoardHealthScore(input: {
  totalCards: number
  doneCards: number
  urgentOpen: number
  wipOverages?: number
}): { score: number, label: string, color: string } {
  if (input.totalCards <= 0)
    return { score: 100, label: 'READY', color: '#34d399' }
  const completionPct = Math.round((input.doneCards / Math.max(1, input.totalCards)) * 100)
  const urgentPenalty = Math.min(30, Math.max(0, input.urgentOpen) * 7)
  const wipPenalty = Math.min(20, Math.max(0, input.wipOverages || 0) * 8)
  const base = Math.round(55 + (completionPct * 0.45))
  const score = Math.max(12, Math.min(100, base - urgentPenalty - wipPenalty))
  if (score >= 82)
    return { score, label: 'ON TRACK', color: '#34d399' }
  if (score >= 60)
    return { score, label: 'STEADY', color: '#fbbf24' }
  return { score, label: 'AT RISK', color: '#f87171' }
}

export function computeSprintProgress(
  sprint: ProjectsSprint | null,
  cards: readonly ProjectsCard[],
  columns: readonly ProjectsColumn[],
): { totalCards: number, doneCards: number, totalPoints: number, donePoints: number, pct: number } {
  if (!sprint)
    return { totalCards: 0, doneCards: 0, totalPoints: 0, donePoints: 0, pct: 0 }
  const closedColIds = new Set(
    columns.filter(c => String(c.github_state_mapping || '').toLowerCase() === 'closed').map(c => Number(c.id)),
  )
  const sprintCards = cards.filter(c => !c.is_archived && Number(c.sprint_id) === Number(sprint.id))
  const totalCards = sprintCards.length
  const doneCards = sprintCards.filter(c => closedColIds.has(Number(c.column_id))).length
  const totalPoints = sprintCards.reduce((sum, c) => sum + Number(c.story_points || 0), 0)
  const donePoints = sprintCards
    .filter(c => closedColIds.has(Number(c.column_id)))
    .reduce((sum, c) => sum + Number(c.story_points || 0), 0)
  const pct = totalPoints > 0
    ? Math.round((donePoints / totalPoints) * 100)
    : (totalCards > 0 ? Math.round((doneCards / totalCards) * 100) : 0)
  return { totalCards, doneCards, totalPoints, donePoints, pct }
}

export function buildBoardDigestMarkdown(input: {
  boardName: string
  columns: readonly ProjectsColumn[]
  cards: readonly ProjectsCard[]
  baseUrl?: string
}): string {
  const colMap = new Map(input.columns.map(c => [Number(c.id), c.name]))
  const lines = [
    `# ${input.boardName} - Board Digest`,
    '',
    `Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC (${input.cards.length} cards)`,
    '',
    '| Key | Title | Column | Priority | Points | GitHub |',
    '| --- | --- | --- | --- | --- | --- |',
  ]
  for (const card of input.cards.slice(0, 60)) {
    const col = colMap.get(Number(card.column_id)) || 'Column'
    const gh = card.github_issue_number
      ? (card.github_issue_url ? `[#${card.github_issue_number}](${card.github_issue_url})` : `#${card.github_issue_number}`)
      : '-'
    const safeTitle = String(card.title || '').replace(/\|/g, '\\|')
    lines.push(`| ${card.card_key} | ${safeTitle} | ${col} | ${card.priority || 'medium'} | ${card.story_points ?? '-'} | ${gh} |`)
  }
  if (input.baseUrl)
    lines.push('', `Dashboard: ${normalizeBaseUrl(input.baseUrl)}/dashboard`)
  return lines.join('\n')
}

export function buildCardAiPrompt(input: {
  card: ProjectsCard
  boardName?: string
  columnName?: string
  sprintName?: string
  checklists?: readonly ProjectsChecklistItem[]
  comments?: readonly ProjectsComment[]
}): string {
  const lines = [
    `Implement ProjectsHQ task ${input.card.card_key}: ${input.card.title}`,
    '',
    '## Context',
    `- Board: ${input.boardName || 'ProjectsHQ'}`,
    `- Column: ${input.columnName || 'Active'}`,
    `- Priority: ${input.card.priority || 'medium'} | Type: ${input.card.card_type || 'task'}${input.card.story_points ? ` | Points: ${input.card.story_points}` : ''}`,
  ]
  if (input.sprintName)
    lines.push(`- Sprint: ${input.sprintName}`)
  if (input.card.github_repo && input.card.github_issue_number)
    lines.push(`- GitHub Issue: ${input.card.github_repo}#${input.card.github_issue_number}${input.card.github_issue_url ? ` (${input.card.github_issue_url})` : ''}`)

  if (input.card.description?.trim())
    lines.push('', '## Description', input.card.description.trim())

  if (input.checklists && input.checklists.length > 0) {
    lines.push('', '## Checklist')
    for (const item of input.checklists)
      lines.push(`- [${item.is_completed ? 'x' : ' '}] ${item.title}`)
  }

  if (input.comments && input.comments.length > 0) {
    lines.push('', '## Recent Notes')
    for (const c of input.comments.slice(-5))
      lines.push(`- **${c.author_name}**: ${c.body}`)
  }

  lines.push(
    '',
    '## Definition of Done',
    '- Implement the change cleanly with tests covering edge cases.',
    '- Run linting and typechecking before finishing.',
  )
  return lines.join('\n')
}

export function loadProfiles(): ProfileStore {
  const raw = readCraftStorage(PROFILES_KEY)
  if (!raw)
    return { activeId: '', profiles: [] }
  try {
    const parsed = JSON.parse(raw) as Partial<ProfileStore>
    const list = Array.isArray(parsed.profiles) ? parsed.profiles.filter(p => p && p.id && p.token) : []
    const activeId = parsed.activeId && list.some(p => p.id === parsed.activeId)
      ? parsed.activeId
      : (list[0]?.id || '')
    return { activeId, profiles: list }
  }
  catch {
    return { activeId: '', profiles: [] }
  }
}

export function saveProfiles(store: ProfileStore): void {
  writeCraftStorage(PROFILES_KEY, JSON.stringify(store))
  notifyOtherWindows({ type: 'projectshq:sync', reason: 'profiles', activeId: store.activeId })
}

export function activeProfile(): ProjectsProfile | null {
  const store = loadProfiles()
  if (!store.profiles.length)
    return null
  return store.profiles.find(p => p.id === store.activeId) ?? store.profiles[0] ?? null
}

export function upsertProfile(profile: ProjectsProfile): ProfileStore {
  const store = loadProfiles()
  const idx = store.profiles.findIndex(p => p.id === profile.id || (p.url === profile.url && p.email.toLowerCase() === profile.email.toLowerCase()))
  const next = [...store.profiles]
  if (idx >= 0)
    next[idx] = { ...next[idx], ...profile }
  else
    next.unshift(profile)
  const updated: ProfileStore = { activeId: profile.id, profiles: next }
  saveProfiles(updated)
  return updated
}

export function selectProfile(id: string): ProjectsProfile | null {
  const store = loadProfiles()
  const picked = store.profiles.find(p => p.id === id) ?? null
  if (!picked)
    return null
  saveProfiles({ activeId: picked.id, profiles: store.profiles })
  return picked
}

export function updateProfileBoardId(profileId: string, boardId: number): void {
  const store = loadProfiles()
  const next = store.profiles.map(p => p.id === profileId ? { ...p, activeBoardId: boardId } : p)
  saveProfiles({ activeId: store.activeId, profiles: next })
}

export function removeProfile(id: string): ProfileStore {
  const store = loadProfiles()
  const next = store.profiles.filter(p => p.id !== id)
  const activeId = store.activeId === id ? (next[0]?.id || '') : store.activeId
  const updated: ProfileStore = { activeId, profiles: next }
  saveProfiles(updated)
  return updated
}

export function openProjectsSettings(pane?: string): boolean {
  return openNativeSettingsWindow('ProjectsHQ', pane)
}

export function saveCachedWorkspace(profileId: string, data: WorkspaceBootstrap): void {
  writeCraftStorage(`${CACHE_PREFIX}ws.${profileId}`, JSON.stringify(data))
}

export function loadCachedWorkspace(profileId: string): WorkspaceBootstrap | null {
  const raw = readCraftStorage(`${CACHE_PREFIX}ws.${profileId}`)
  if (!raw)
    return null
  try {
    return JSON.parse(raw) as WorkspaceBootstrap
  }
  catch {
    return null
  }
}

export function saveCachedBoard(profileId: string, boardId: number, data: BoardSnapshot): void {
  writeCraftStorage(`${CACHE_PREFIX}board.${profileId}.${boardId}`, JSON.stringify(data))
}

export function loadCachedBoard(profileId: string, boardId: number): BoardSnapshot | null {
  const raw = readCraftStorage(`${CACHE_PREFIX}board.${profileId}.${boardId}`)
  if (!raw)
    return null
  try {
    return JSON.parse(raw) as BoardSnapshot
  }
  catch {
    return null
  }
}

async function refreshAccessToken(profile: ProjectsProfile): Promise<ProjectsProfile | null> {
  if (!profile.refreshToken)
    return null
  try {
    const res = await fetch(`${normalizeBaseUrl(profile.url)}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ refresh_token: profile.refreshToken }),
    })
    if (!res.ok)
      return null
    const data = await res.json().catch(() => null) as Record<string, any> | null
    const nextToken = String(data?.access_token || data?.token || '').trim()
    if (!nextToken)
      return null
    const updated: ProjectsProfile = {
      ...profile,
      token: nextToken,
      refreshToken: String(data?.refresh_token || profile.refreshToken).trim() || undefined,
    }
    upsertProfile(updated)
    return updated
  }
  catch {
    return null
  }
}

async function apiRequest<T = any>(
  profile: ProjectsProfile,
  path: string,
  options: { method?: string, body?: unknown } = {},
): Promise<T> {
  const base = normalizeBaseUrl(profile.url)
  const run = async (token: string) => fetch(`${base}${path}`, {
    method: options.method || 'GET',
    headers: {
      'Accept': 'application/json',
      'Authorization': `Bearer ${token}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })

  let res = await run(profile.token)
  if (res.status === 401 && profile.refreshToken) {
    const refreshed = await refreshAccessToken(profile)
    if (refreshed)
      res = await run(refreshed.token)
  }

  const data = await res.json().catch(() => ({})) as Record<string, any>
  if (!res.ok)
    throw new Error(String(data?.error || data?.message || `Request failed (${res.status})`))
  return data as T
}

export async function signInWithCredentials(input: {
  url: string
  email: string
  password: string
  name?: string
}): Promise<{ profile: ProjectsProfile, workspace: WorkspaceBootstrap }> {
  const base = normalizeBaseUrl(input.url)
  const res = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ email: input.email.trim(), password: input.password, remember: true }),
  })
  const data = await res.json().catch(() => ({})) as Record<string, any>
  if (!res.ok)
    throw new Error(String(data?.error || data?.message || 'Incorrect email or password'))
  const token = String(data?.access_token || data?.token || '').trim()
  if (!token)
    throw new Error('Server did not return an access token')

  const tempProfile: ProjectsProfile = {
    id: `phq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: input.name?.trim() || '',
    url: base,
    email: input.email.trim(),
    token,
    refreshToken: String(data?.refresh_token || '').trim() || undefined,
    createdAt: new Date().toISOString(),
  }
  const workspace = await fetchWorkspace(tempProfile)
  const finalProfile: ProjectsProfile = {
    ...tempProfile,
    name: tempProfile.name || workspace.workspace.name || workspace.user.name || 'ProjectsHQ',
    userName: workspace.user.name,
    workspaceName: workspace.workspace.name,
    activeBoardId: workspace.boards[0]?.id,
  }
  upsertProfile(finalProfile)
  saveCachedWorkspace(finalProfile.id, workspace)
  return { profile: finalProfile, workspace }
}

export async function registerAccount(input: {
  url: string
  name: string
  email: string
  password: string
}): Promise<{ profile: ProjectsProfile, workspace: WorkspaceBootstrap }> {
  const base = normalizeBaseUrl(input.url)
  const res = await fetch(`${base}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({
      name: input.name.trim(),
      email: input.email.trim(),
      password: input.password,
    }),
  })
  const data = await res.json().catch(() => ({})) as Record<string, any>
  if (!res.ok)
    throw new Error(String(data?.error || data?.message || 'Registration failed'))

  const token = String(data?.access_token || data?.token || '').trim()
  if (!token)
    return signInWithCredentials({ url: base, email: input.email, password: input.password, name: input.name })

  const tempProfile: ProjectsProfile = {
    id: `phq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: input.name.trim() || 'ProjectsHQ',
    url: base,
    email: input.email.trim(),
    token,
    refreshToken: String(data?.refresh_token || '').trim() || undefined,
    createdAt: new Date().toISOString(),
  }
  const workspace = await fetchWorkspace(tempProfile)
  const finalProfile: ProjectsProfile = {
    ...tempProfile,
    name: workspace.workspace.name || tempProfile.name,
    userName: workspace.user.name,
    workspaceName: workspace.workspace.name,
    activeBoardId: workspace.boards[0]?.id,
  }
  upsertProfile(finalProfile)
  saveCachedWorkspace(finalProfile.id, workspace)
  return { profile: finalProfile, workspace }
}

export async function connectWithBearerToken(input: {
  url: string
  token: string
  name?: string
}): Promise<{ profile: ProjectsProfile, workspace: WorkspaceBootstrap }> {
  const base = normalizeBaseUrl(input.url)
  const cleanToken = String(input.token || '').trim().replace(/^Bearer\s+/i, '')
  if (!cleanToken)
    throw new Error('Access token is required')

  const tempProfile: ProjectsProfile = {
    id: `phq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: input.name?.trim() || '',
    url: base,
    email: '',
    token: cleanToken,
    createdAt: new Date().toISOString(),
  }
  const workspace = await fetchWorkspace(tempProfile)
  const finalProfile: ProjectsProfile = {
    ...tempProfile,
    name: tempProfile.name || workspace.workspace.name || workspace.user.name || 'ProjectsHQ',
    email: workspace.user.email,
    userName: workspace.user.name,
    workspaceName: workspace.workspace.name,
    activeBoardId: workspace.boards[0]?.id,
  }
  upsertProfile(finalProfile)
  saveCachedWorkspace(finalProfile.id, workspace)
  return { profile: finalProfile, workspace }
}

export async function testConnection(profile: ProjectsProfile): Promise<{ ok: boolean, latencyMs: number, boardCount?: number, cardCount?: number, error?: string }> {
  const start = Date.now()
  try {
    const ws = await fetchWorkspace(profile)
    return {
      ok: true,
      latencyMs: Date.now() - start,
      boardCount: ws.boards.length,
      cardCount: ws.stats.totalCards,
    }
  }
  catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Connection failed',
    }
  }
}

export async function fetchWorkspace(profile: ProjectsProfile): Promise<WorkspaceBootstrap> {
  const data = await apiRequest<Omit<WorkspaceBootstrap, 'fetchedAt'>>(profile, '/api/workspace')
  const snapshot: WorkspaceBootstrap = {
    ...data,
    fetchedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  }
  saveCachedWorkspace(profile.id, snapshot)
  return snapshot
}

export async function fetchBoard(profile: ProjectsProfile, boardId: number): Promise<BoardSnapshot> {
  const data = await apiRequest<Omit<BoardSnapshot, 'fetchedAt'>>(profile, `/api/boards/${boardId}`)
  const snapshot: BoardSnapshot = {
    ...data,
    fetchedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  }
  saveCachedBoard(profile.id, boardId, snapshot)
  return snapshot
}

export async function createBoard(profile: ProjectsProfile, payload: { name: string, key_prefix?: string, description?: string, accent_color?: string }): Promise<{ board: ProjectsBoard, columns: ProjectsColumn[] }> {
  return apiRequest(profile, '/api/boards', { method: 'POST', body: payload })
}

export async function createCard(profile: ProjectsProfile, boardId: number, payload: {
  title: string
  description?: string
  column_id?: number
  priority?: CardPriority | string
  card_type?: CardType | string
  story_points?: number | null
  sprint_id?: number | null
  post_to_github?: boolean
  github_repo?: string
}): Promise<{ card: ProjectsCard, githubError?: string | null }> {
  return apiRequest(profile, `/api/boards/${boardId}/cards`, { method: 'POST', body: payload })
}

export async function fetchCardDetail(profile: ProjectsProfile, cardId: number): Promise<CardDetailPayload> {
  return apiRequest(profile, `/api/cards/${cardId}`)
}

export async function updateCard(profile: ProjectsProfile, cardId: number, payload: Partial<{
  title: string
  description: string
  priority: string
  card_type: string
  story_points: number | null
  due_date: string | null
  column_id: number
  sprint_id: number | null
  assignee_name: string | null
  sync_github: boolean
}>): Promise<{ card: ProjectsCard, githubError?: string | null }> {
  return apiRequest(profile, `/api/cards/${cardId}`, { method: 'PATCH', body: payload })
}

export async function moveCard(profile: ProjectsProfile, cardId: number, columnId: number, position = 0): Promise<{ card: ProjectsCard, githubError?: string | null }> {
  return apiRequest(profile, `/api/cards/${cardId}/move`, { method: 'POST', body: { column_id: columnId, position } })
}

export async function pushCardToGitHub(profile: ProjectsProfile, cardId: number, repoFullName?: string): Promise<{ ok: boolean, action: string, card: ProjectsCard }> {
  return apiRequest(profile, `/api/cards/${cardId}/push-github`, {
    method: 'POST',
    body: repoFullName ? { github_repo: repoFullName } : {},
  })
}

export async function bulkUpdateCards(profile: ProjectsProfile, payload: {
  card_ids: number[]
  column_id?: number
  priority?: string
  sprint_id?: number | null
  archive?: boolean
}): Promise<{ ok: boolean, updated: number }> {
  return apiRequest(profile, '/api/cards/bulk', { method: 'POST', body: payload })
}

export async function deleteCard(profile: ProjectsProfile, cardId: number): Promise<{ ok: boolean }> {
  return apiRequest(profile, `/api/cards/${cardId}`, { method: 'DELETE' })
}

export async function addChecklistItem(profile: ProjectsProfile, cardId: number, title: string): Promise<{ item: ProjectsChecklistItem }> {
  return apiRequest(profile, `/api/cards/${cardId}/checklists`, { method: 'POST', body: { title } })
}

export async function toggleChecklistItem(profile: ProjectsProfile, itemId: number, isCompleted: boolean): Promise<{ item: ProjectsChecklistItem }> {
  return apiRequest(profile, `/api/checklists/${itemId}`, { method: 'PATCH', body: { is_completed: isCompleted } })
}

export async function deleteChecklistItem(profile: ProjectsProfile, itemId: number): Promise<{ ok: boolean }> {
  return apiRequest(profile, `/api/checklists/${itemId}`, { method: 'DELETE' })
}

export async function addCardComment(profile: ProjectsProfile, cardId: number, body: string, postToGitHub = false): Promise<{ comment: ProjectsComment, githubError?: string | null }> {
  return apiRequest(profile, `/api/cards/${cardId}/comments`, {
    method: 'POST',
    body: { body, post_to_github: postToGitHub },
  })
}

export async function createSprint(profile: ProjectsProfile, boardId: number, payload: { name: string, goal?: string }): Promise<{ sprint: ProjectsSprint }> {
  return apiRequest(profile, `/api/boards/${boardId}/sprints`, { method: 'POST', body: payload })
}

export async function startSprint(profile: ProjectsProfile, sprintId: number): Promise<{ sprint: ProjectsSprint }> {
  return apiRequest(profile, `/api/sprints/${sprintId}/start`, { method: 'POST', body: {} })
}

export async function completeSprint(profile: ProjectsProfile, sprintId: number): Promise<{ sprint: ProjectsSprint }> {
  return apiRequest(profile, `/api/sprints/${sprintId}/complete`, { method: 'POST', body: {} })
}

export async function connectGitHub(profile: ProjectsProfile, payload: {
  access_token?: string
  use_env_token?: boolean
  watched_orgs?: string[]
  auto_sync_enabled?: boolean
  auto_push_enabled?: boolean
  sync_prs?: boolean
}): Promise<{ ok: boolean, account_login: string, repos: ProjectsGitHubRepo[] }> {
  return apiRequest(profile, '/api/github/connect', { method: 'POST', body: payload })
}

export async function discoverGitHubRepos(profile: ProjectsProfile): Promise<{ ok: boolean, repos: ProjectsGitHubRepo[] }> {
  return apiRequest(profile, '/api/github/discover', { method: 'POST', body: {} })
}

export async function updateGitHubRepo(profile: ProjectsProfile, repoId: number, payload: {
  sync_enabled?: boolean
  auto_create_board?: boolean
  board_id?: number | null
}): Promise<{ repo: ProjectsGitHubRepo }> {
  return apiRequest(profile, `/api/github/repos/${repoId}`, { method: 'PATCH', body: payload })
}

export async function syncGitHub(profile: ProjectsProfile, payload: {
  repo_id?: number
  enable_all?: boolean
  force?: boolean
} = {}): Promise<Record<string, any>> {
  return apiRequest(profile, '/api/github/sync', { method: 'POST', body: payload })
}

export async function updateGitHubSettings(profile: ProjectsProfile, payload: {
  auto_sync_enabled?: boolean
  auto_push_enabled?: boolean
  sync_prs?: boolean
}): Promise<{ ok: boolean }> {
  return apiRequest(profile, '/api/github/settings', { method: 'PATCH', body: payload })
}

export async function disconnectGitHub(profile: ProjectsProfile): Promise<{ ok: boolean }> {
  return apiRequest(profile, '/api/github/disconnect', { method: 'DELETE' })
}
