import {
  listCraftStorageKeys,
  notifyOtherWindows,
  openExternalUrl,
  openNativeSettingsWindow,
  purgeLegacyLocalStorageDuplicates,
  readCraftStorage,
  readSecureSecret,
  removeCraftStorage,
  removeSecureSecret,
  triggerHaptic,
  writeCraftStorage,
  writeSecureSecret,
} from './desktop-sync'

export { openExternalUrl, triggerHaptic }

export const DEFAULT_PROJECTSHQ_URL = 'https://projectshq.org'
const PROFILES_KEY = 'projectshq.native.profiles.v1'
const CACHE_PREFIX = 'projectshq.native.cache.v1.'
const CACHE_INDEX_KEY = 'projectshq.native.cacheIndex.v1'
const SECURE_TOKEN_PREFIX = 'projectshq.native.token.'
const MAX_CACHED_BOARDS = 2
const MAX_CACHED_BOARD_CARDS = 250
const MAX_CACHED_DESC_LEN = 160
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000
const SYNC_REQUEST_TIMEOUT_MS = 45_000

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
  assignee_avatar?: string | null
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
  summary?: string | null
  subject?: string | null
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

export interface TeamMemberInfo {
  id: number
  user_id: number
  name: string
  email: string
  avatar?: string | null
  role: string
  status: string
}

export interface TeamMemberBoardEntry {
  user_id: number
  name: string
  email: string
  avatar?: string | null
  role: string
  board: ProjectsBoard | null
  open_count: number
  in_progress_count: number
  urgent_count: number
  done_count: number
  cards: ProjectsCard[]
}

export interface TeamBoardsPayload {
  team: WorkspaceBootstrap['team']
  members: TeamMemberBoardEntry[]
}

export interface WorkspaceBootstrap {
  user: { id: number, name: string, email: string, avatar?: string | null }
  workspace: ProjectsWorkspaceSummary
  team?: {
    id: number
    name: string
    description?: string | null
    role: string
    memberCount: number
    members: TeamMemberInfo[]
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

const PRIORITY_TONES = {
  urgent: Object.freeze({ bg: '#ef444424', fg: '#ef4444', label: 'Urgent' }),
  high: Object.freeze({ bg: '#f9731624', fg: '#f97316', label: 'High' }),
  medium: Object.freeze({ bg: '#403D6E28', fg: '#826897', label: 'Medium' }),
  low: Object.freeze({ bg: '#64748b24', fg: '#64748b', label: 'Low' }),
} as const

const PRIORITY_TONES_DARK = {
  urgent: Object.freeze({ bg: '#b91c1c', fg: '#ffffff', label: 'Urgent' }),
  high: Object.freeze({ bg: '#c2410c', fg: '#ffffff', label: 'High' }),
  medium: Object.freeze({ bg: '#5b4b8a', fg: '#f5f3ff', label: 'Medium' }),
  low: Object.freeze({ bg: '#475569', fg: '#f1f5f9', label: 'Low' }),
} as const

export function priorityTone(priority: string | null | undefined): { bg: string, fg: string, label: string } {
  switch (String(priority || '').toLowerCase()) {
    case 'urgent':
      return PRIORITY_TONES.urgent
    case 'high':
      return PRIORITY_TONES.high
    case 'low':
      return PRIORITY_TONES.low
    default:
      return PRIORITY_TONES.medium
  }
}

export function priorityToneOnDark(priority: string | null | undefined): { bg: string, fg: string, label: string } {
  switch (String(priority || '').toLowerCase()) {
    case 'urgent':
      return PRIORITY_TONES_DARK.urgent
    case 'high':
      return PRIORITY_TONES_DARK.high
    case 'low':
      return PRIORITY_TONES_DARK.low
    default:
      return PRIORITY_TONES_DARK.medium
  }
}

export interface ParsedDeepLink {
  kind: 'board' | 'card' | 'section' | 'settings' | 'member'
  boardId?: number
  cardId?: number
  memberUserId?: number
  section?: 'overview' | 'board' | 'list' | 'sprints' | 'team' | 'github'
  pane?: string
}

export function parseDeepLink(rawUrl: string): ParsedDeepLink | null {
  const clean = String(rawUrl || '').trim()
  if (!clean)
    return null
  try {
    const parsed = new URL(clean)
    const host = parsed.hostname.toLowerCase()
    const segments = parsed.pathname.split('/').filter(Boolean)
    const target = host || segments[0]?.toLowerCase() || ''
    const arg = host ? (segments[0] || '') : (segments[1] || '')
    if (target === 'board' && arg) {
      const boardId = Number(arg)
      if (Number.isFinite(boardId) && boardId > 0)
        return { kind: 'board', boardId }
    }
    if (target === 'card' && arg) {
      const cardId = Number(arg)
      if (Number.isFinite(cardId) && cardId > 0)
        return { kind: 'card', cardId }
    }
    if (target === 'team' && arg) {
      const memberUserId = Number(arg)
      if (Number.isFinite(memberUserId) && memberUserId > 0)
        return { kind: 'member', memberUserId }
    }
    if (target === 'section' || target === 'overview' || target === 'list' || target === 'sprints' || target === 'team' || target === 'github') {
      const sec = (target === 'section' ? arg : target).toLowerCase()
      if (sec === 'overview' || sec === 'board' || sec === 'list' || sec === 'sprints' || sec === 'team' || sec === 'github')
        return { kind: 'section', section: sec }
    }
    if (target === 'settings')
      return { kind: 'settings', pane: arg || 'workspaces' }
  }
  catch {}
  return null
}

const MEMBER_AVATAR_GRADIENTS: ReadonlyArray<{ from: string, to: string, accent: string }> = [
  Object.freeze({ from: '#4f46e5', to: '#7c3aed', accent: '#818cf8' }),
  Object.freeze({ from: '#0284c7', to: '#06b6d4', accent: '#38bdf8' }),
  Object.freeze({ from: '#059669', to: '#14b8a6', accent: '#34d399' }),
  Object.freeze({ from: '#d97706', to: '#f97316', accent: '#fbbf24' }),
  Object.freeze({ from: '#db2777', to: '#f43f5e', accent: '#fb7185' }),
  Object.freeze({ from: '#7c3aed', to: '#c026d3', accent: '#c084fc' }),
]

export function memberInitials(name: string | null | undefined): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0)
    return 'TM'
  if (parts.length === 1)
    return parts[0]!.slice(0, 2).toUpperCase()
  return `${parts[0]![0] || ''}${parts[parts.length - 1]![0] || ''}`.toUpperCase()
}

export function memberAvatarGradient(index: number): { from: string, to: string, accent: string } {
  return MEMBER_AVATAR_GRADIENTS[Math.abs(index) % MEMBER_AVATAR_GRADIENTS.length] ?? MEMBER_AVATAR_GRADIENTS[0]!
}

export function buildTeamRoster(ws: WorkspaceBootstrap | null): TeamMemberInfo[] {
  if (!ws)
    return []
  if (ws.team?.members?.length)
    return ws.team.members
  if (ws.user) {
    return [{
      id: ws.user.id,
      user_id: ws.user.id,
      name: ws.user.name,
      email: ws.user.email,
      avatar: ws.user.avatar ?? ws.github?.account_avatar ?? null,
      role: 'owner',
      status: 'active',
    }]
  }
  return []
}

export function normalizeAvatarUrl(url: string | null | undefined, size = 96): string {
  const raw = String(url || '').trim()
  if (!raw || !/^https?:\/\//i.test(raw))
    return ''
  if (/avatars\.githubusercontent\.com/i.test(raw)) {
    if (/[?&]s=\d+/i.test(raw))
      return raw
    return `${raw}${raw.includes('?') ? '&' : '?'}s=${size}`
  }
  return raw
}

export function resolveMemberAvatar(
  member: Pick<TeamMemberInfo, 'user_id' | 'name' | 'email' | 'avatar'>,
  ws: WorkspaceBootstrap | null,
  cards: readonly ProjectsCard[] = [],
  avatarCache: Readonly<Record<string, string>> = {},
): string {
  const direct = normalizeAvatarUrl(member.avatar)
  if (direct)
    return direct

  const cached = normalizeAvatarUrl(avatarCache[String(member.user_id)])
  if (cached)
    return cached

  if (ws?.user && Number(ws.user.id) === Number(member.user_id)) {
    const selfAvatar = normalizeAvatarUrl(ws.user.avatar || ws.github?.account_avatar)
    if (selfAvatar)
      return selfAvatar
  }

  const lowerName = String(member.name || '').trim().toLowerCase()
  const emailLower = String(member.email || '').trim().toLowerCase()
  const emailLocal = emailLower.split('@')[0] || ''
  const firstLower = lowerName.split(/\s+/)[0] || ''

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i]!
    const url = normalizeAvatarUrl(card.assignee_avatar)
    if (!url)
      continue
    const assignee = String(card.assignee_name || '').trim().toLowerCase()
    if (!assignee)
      continue
    if (assignee === lowerName || assignee === emailLower || (emailLocal.length >= 3 && assignee === emailLocal) || (firstLower.length >= 3 && assignee === firstLower))
      return url
  }

  return ''
}

interface AvatarCacheRecord {
  updatedAt: number
  map: Record<string, string>
}

const AVATAR_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000

export function loadCachedAvatarMap(profileId: string): Record<string, string> {
  const raw = readCraftStorage(`${CACHE_PREFIX}avatars.${profileId}`)
  if (!raw)
    return {}
  try {
    const parsed = JSON.parse(raw) as AvatarCacheRecord | Record<string, string>
    if (parsed && typeof parsed === 'object' && 'map' in parsed && parsed.map && typeof parsed.map === 'object')
      return { ...(parsed.map as Record<string, string>) }
    if (parsed && typeof parsed === 'object')
      return { ...(parsed as Record<string, string>) }
  }
  catch {
    return {}
  }
  return {}
}

export function saveCachedAvatarMap(profileId: string, map: Record<string, string>): void {
  const payload: AvatarCacheRecord = { updatedAt: Date.now(), map }
  writeCraftStorage(`${CACHE_PREFIX}avatars.${profileId}`, JSON.stringify(payload))
}

function isAvatarCacheFresh(profileId: string): boolean {
  const raw = readCraftStorage(`${CACHE_PREFIX}avatars.${profileId}`)
  if (!raw)
    return false
  try {
    const parsed = JSON.parse(raw) as Partial<AvatarCacheRecord>
    return typeof parsed?.updatedAt === 'number' && (Date.now() - parsed.updatedAt) < AVATAR_CACHE_TTL_MS
  }
  catch {
    return false
  }
}

function scoreGitHubLoginForMember(login: string, member: Pick<TeamMemberInfo, 'name' | 'email'>): number {
  const cleanLogin = login.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!cleanLogin)
    return 0
  const nameTokens = String(member.name || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean)
  const first = nameTokens[0] || ''
  const second = nameTokens[1] || ''
  const last = nameTokens.length > 1 ? nameTokens[nameTokens.length - 1] || '' : ''
  const emailLocal = String(member.email || '').toLowerCase().split('@')[0]?.replace(/[^a-z0-9]/g, '') || ''

  if (first && second && cleanLogin.startsWith(first + second))
    return 100
  if (first && last && cleanLogin.startsWith(first + last))
    return 95
  if (first && last && cleanLogin.includes(first) && cleanLogin.includes(last))
    return 90
  if (first && second && cleanLogin.includes(first) && cleanLogin.includes(second))
    return 85
  if (emailLocal.length >= 4 && cleanLogin === emailLocal)
    return 80
  if (emailLocal.length >= 4 && cleanLogin.startsWith(emailLocal))
    return 70
  if (first.length >= 4 && cleanLogin.startsWith(first))
    return 60
  return 0
}

/**
 * Resolves real GitHub avatars for any team members whose backend profile does
 * not yet carry an `avatar` URL, using public member listings of the workspace's
 * watched GitHub organizations and caching results locally for 7 days.
 */
export async function resolveMissingTeamAvatars(
  profileId: string,
  ws: WorkspaceBootstrap | null,
  roster: readonly TeamMemberInfo[],
  cards: readonly ProjectsCard[] = [],
): Promise<Record<string, string>> {
  const current = loadCachedAvatarMap(profileId)
  if (!ws || roster.length === 0)
    return current

  const missing = roster.filter(m => !resolveMemberAvatar(m, ws, cards, current))
  if (missing.length === 0)
    return current

  const watchedOrgs = Array.isArray(ws.github?.watched_orgs) ? ws.github!.watched_orgs : []
  const teamSlug = String(ws.team?.name || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const emailDomains = roster
    .map(m => String(m.email || '').toLowerCase().split('@')[1]?.split('.')[0] || '')
    .filter(Boolean)

  const orgCandidates = Array.from(new Set([
    ...watchedOrgs,
    ...(ws.github?.repos ?? []).map(r => r.owner).filter(Boolean),
  ])).sort((a, b) => {
    const al = a.toLowerCase()
    const bl = b.toLowerCase()
    const aPriority = (emailDomains.some(d => al.includes(d)) ? 2 : 0) + (teamSlug && al.includes(teamSlug) ? 1 : 0)
    const bPriority = (emailDomains.some(d => bl.includes(d)) ? 2 : 0) + (teamSlug && bl.includes(teamSlug) ? 1 : 0)
    return bPriority - aPriority
  }).slice(0, 3)

  if (orgCandidates.length === 0)
    return current

  // Skip hitting GitHub again if cache is fresh and we already tried recently
  if (isAvatarCacheFresh(profileId) && Object.keys(current).length >= roster.length)
    return current

  const next = { ...current }
  let changed = false

  for (const org of orgCandidates) {
    const stillMissing = missing.filter(m => !next[String(m.user_id)])
    if (stillMissing.length === 0)
      break
    try {
      const res = await fetch(`https://api.github.com/orgs/${encodeURIComponent(org)}/public_members?per_page=50`, {
        method: 'GET',
        headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'ProjectsHQ-Desktop' },
      })
      if (!res.ok)
        continue
      const ghMembers = await res.json().catch(() => []) as Array<{ login?: string, avatar_url?: string }>
      if (!Array.isArray(ghMembers) || ghMembers.length === 0)
        continue

      for (const member of stillMissing) {
        let bestScore = 0
        let bestAvatar = ''
        for (const gh of ghMembers) {
          if (!gh?.login || !gh?.avatar_url)
            continue
          const score = scoreGitHubLoginForMember(gh.login, member)
          if (score > bestScore) {
            bestScore = score
            bestAvatar = normalizeAvatarUrl(gh.avatar_url)
          }
        }
        if (bestScore >= 60 && bestAvatar) {
          next[String(member.user_id)] = bestAvatar
          changed = true
        }
      }
    }
    catch {
      // Offline or rate-limited — fall back gracefully to gradient initials
    }
  }

  if (changed)
    saveCachedAvatarMap(profileId, next)
  return next
}

export function matchMemberPersonalBoard(member: Pick<TeamMemberInfo, 'user_id' | 'name'>, boards: readonly ProjectsBoard[]): ProjectsBoard | null {
  const targetSlug = `member-${Number(member.user_id)}`
  const lowerName = String(member.name || '').trim().toLowerCase()
  const lowerPossessive = `${lowerName}'s board`
  return boards.find(b =>
    String(b.slug || '').toLowerCase() === targetSlug
    || String(b.name || '').trim().toLowerCase() === lowerPossessive
    || String(b.name || '').trim().toLowerCase() === lowerName,
  ) ?? null
}

export function cardBelongsToMember(card: ProjectsCard, member: Pick<TeamMemberInfo, 'user_id' | 'name' | 'email'>, personalBoardId?: number | null): boolean {
  if (personalBoardId != null && Number(card.board_id) === Number(personalBoardId))
    return true
  const assignee = String(card.assignee_name || '').trim().toLowerCase()
  if (!assignee)
    return false
  const nameLower = String(member.name || '').trim().toLowerCase()
  const emailLower = String(member.email || '').trim().toLowerCase()
  const firstLower = nameLower.split(/\s+/)[0] || ''
  return assignee === nameLower || assignee === emailLower || (Boolean(firstLower) && assignee === firstLower)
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

  let requireGithub = Boolean(opts.githubOnly)
  let requireLocal = false
  let tokenPriority = ''
  let tokenType = ''
  const textTokens: string[] = []

  for (const tok of tokens) {
    if (tok === 'is:github' || tok === 'has:github')
      requireGithub = true
    else if (tok === 'is:local')
      requireLocal = true
    else if (tok.startsWith('priority:'))
      tokenPriority = tok.slice('priority:'.length)
    else if (tok.startsWith('type:'))
      tokenType = tok.slice('type:'.length)
    else
      textTokens.push(tok)
  }

  const hasTextTokens = textTokens.length > 0
  const result: ProjectsCard[] = []

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i]!
    if (card.is_archived)
      continue
    if (opts.columnId != null && Number(card.column_id) !== Number(opts.columnId))
      continue
    if (opts.sprintId === 'backlog' && card.sprint_id != null)
      continue
    if (typeof opts.sprintId === 'number' && Number(card.sprint_id) !== opts.sprintId)
      continue
    if (requireGithub && !card.github_issue_number)
      continue
    if (requireLocal && card.github_issue_number)
      continue
    if (priorityFilter !== 'all' && String(card.priority || 'medium').toLowerCase() !== priorityFilter)
      continue
    if (tokenPriority && String(card.priority || '').toLowerCase() !== tokenPriority)
      continue
    if (typeFilter !== 'all' && String(card.card_type || 'task').toLowerCase() !== typeFilter)
      continue
    if (tokenType && String(card.card_type || '').toLowerCase() !== tokenType)
      continue

    if (hasTextTokens) {
      const labelsText = Array.isArray(card.labels)
        ? card.labels.map(l => typeof l === 'string' ? l : String((l as any)?.name || '')).join(' ')
        : ''
      const hay = `${card.card_key} ${card.title} ${card.description || ''} ${card.github_repo || ''} ${card.github_issue_number ? `#${card.github_issue_number}` : ''} ${card.assignee_name || ''} ${labelsText}`.toLowerCase()

      let matched = true
      for (let t = 0; t < textTokens.length; t++) {
        if (!hay.includes(textTokens[t]!)) {
          matched = false
          break
        }
      }
      if (!matched)
        continue
    }

    result.push(card)
  }

  return result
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
    const list = Array.isArray(parsed.profiles)
      ? parsed.profiles
          .filter((p): p is ProjectsProfile => Boolean(p && p.id))
          .map((p) => {
            const keychainToken = readSecureSecret(`${SECURE_TOKEN_PREFIX}${p.id}`)
            const token = keychainToken || String(p.token || '')
            return { ...p, token }
          })
          .filter(p => Boolean(p.token))
      : []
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
  const storedProfiles = store.profiles.map((p) => {
    if (p.token) {
      const key = `${SECURE_TOKEN_PREFIX}${p.id}`
      if (writeSecureSecret(key, p.token) && readSecureSecret(key) === p.token)
        return { ...p, token: '' }
    }
    return p
  })
  writeCraftStorage(PROFILES_KEY, JSON.stringify({ activeId: store.activeId, profiles: storedProfiles }))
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
  const cur = store.profiles.find(p => p.id === profileId)
  if (cur && Number(cur.activeBoardId) === Number(boardId))
    return
  const next = store.profiles.map(p => p.id === profileId ? { ...p, activeBoardId: boardId } : p)
  saveProfiles({ activeId: store.activeId, profiles: next })
}

export function removeProfile(id: string): ProfileStore {
  const store = loadProfiles()
  const next = store.profiles.filter(p => p.id !== id)
  const activeId = store.activeId === id ? (next[0]?.id || '') : store.activeId
  const updated: ProfileStore = { activeId, profiles: next }
  removeSecureSecret(`${SECURE_TOKEN_PREFIX}${id}`)
  void clearProfileCaches(id)
  saveProfiles(updated)
  return updated
}

export function openProjectsSettings(pane?: string): boolean {
  return openNativeSettingsWindow('ProjectsHQ', pane)
}

function readCacheIndex(): string[] {
  const raw = readCraftStorage(CACHE_INDEX_KEY)
  if (!raw)
    return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : []
  }
  catch {
    return []
  }
}

function writeCacheIndex(keys: string[]): void {
  writeCraftStorage(CACHE_INDEX_KEY, JSON.stringify(keys))
}

/**
 * Strips bulky multi-KB GitHub markdown bodies and redundant raw JSON columns
 * before persisting snapshots into NSUserDefaults so plist size stays < 300 KB
 * instead of ballooning to tens of megabytes.
 */
export function compactBoardForCache(data: BoardSnapshot): BoardSnapshot {
  const compactCards: ProjectsCard[] = data.cards.slice(0, MAX_CACHED_BOARD_CARDS).map(c => ({
    id: c.id,
    board_id: c.board_id,
    column_id: c.column_id,
    sprint_id: c.sprint_id ?? null,
    card_key: c.card_key,
    title: c.title,
    description: c.description ? String(c.description).slice(0, MAX_CACHED_DESC_LEN) : null,
    priority: c.priority,
    card_type: c.card_type,
    story_points: c.story_points ?? null,
    assignee_name: c.assignee_name ?? null,
    due_date: c.due_date ?? null,
    position: c.position,
    labels: Array.isArray(c.labels) ? c.labels.slice(0, 6) : undefined,
    is_archived: Boolean(c.is_archived),
    github_repo: c.github_repo ?? null,
    github_issue_number: c.github_issue_number ?? null,
    github_issue_url: c.github_issue_url ?? null,
    github_state: c.github_state ?? null,
    github_is_pr: Boolean(c.github_is_pr),
    checklist_total: c.checklist_total ?? 0,
    checklist_done: c.checklist_done ?? 0,
    comment_count: c.comment_count ?? 0,
    updated_at: c.updated_at ?? null,
  }))
  return {
    board: data.board,
    columns: data.columns,
    cards: compactCards,
    sprints: data.sprints,
    fetchedAt: data.fetchedAt,
  }
}

export function compactWorkspaceForCache(data: WorkspaceBootstrap): WorkspaceBootstrap {
  return {
    ...data,
    activities: (data.activities ?? []).slice(0, 15),
    github: data.github
      ? {
          ...data.github,
          repos: (data.github.repos ?? []).map(r => ({
            ...r,
            description: r.description ? String(r.description).slice(0, 120) : null,
          })),
        }
      : { connected: false, repos: [] },
  }
}

export function saveCachedWorkspace(profileId: string, data: WorkspaceBootstrap): void {
  writeCraftStorage(`${CACHE_PREFIX}ws.${profileId}`, JSON.stringify(compactWorkspaceForCache(data)))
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
  const key = `${CACHE_PREFIX}board.${profileId}.${boardId}`
  writeCraftStorage(key, JSON.stringify(compactBoardForCache(data)))
  const index = readCacheIndex().filter(k => k !== key)
  index.unshift(key)
  while (index.length > MAX_CACHED_BOARDS) {
    const evicted = index.pop()
    if (evicted)
      removeCraftStorage(evicted)
  }
  writeCacheIndex(index)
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

export async function clearProfileCaches(profileId?: string): Promise<number> {
  purgeLegacyLocalStorageDuplicates()
  const keys = await listCraftStorageKeys()
  let removed = 0
  for (const key of keys) {
    if (!key.startsWith(CACHE_PREFIX))
      continue
    if (!profileId || key.includes(`.${profileId}.`) || key.endsWith(`.${profileId}`)) {
      removeCraftStorage(key)
      removed += 1
    }
  }
  if (!profileId) {
    removeCraftStorage(CACHE_INDEX_KEY)
  }
  else {
    const remaining = readCacheIndex().filter(k => !k.includes(`.${profileId}.`))
    writeCacheIndex(remaining)
  }
  return removed
}

/**
 * One-time startup hygiene: purges legacy duplicate localStorage mirrors and
 * evicts stale/orphaned multi-MB board caches from NSUserDefaults.
 */
export async function cleanupLegacyStorageCaches(): Promise<number> {
  purgeLegacyLocalStorageDuplicates()
  const store = loadProfiles()
  const validProfileIds = new Set(store.profiles.map(p => p.id))
  const keepBoardKeys = new Set(readCacheIndex().slice(0, MAX_CACHED_BOARDS))
  const keys = await listCraftStorageKeys()
  let removed = 0

  for (const key of keys) {
    if (!key.startsWith(CACHE_PREFIX))
      continue
    if (key.startsWith(`${CACHE_PREFIX}avatars.`)) {
      const pid = key.slice(`${CACHE_PREFIX}avatars.`.length)
      if (!validProfileIds.has(pid)) {
        removeCraftStorage(key)
        removed += 1
      }
      continue
    }
    if (key.startsWith(`${CACHE_PREFIX}ws.`)) {
      const pid = key.slice(`${CACHE_PREFIX}ws.`.length)
      if (!validProfileIds.has(pid)) {
        removeCraftStorage(key)
        removed += 1
      }
      continue
    }
    if (key.startsWith(`${CACHE_PREFIX}board.`)) {
      const rest = key.slice(`${CACHE_PREFIX}board.`.length)
      const lastDot = rest.lastIndexOf('.')
      const pid = lastDot > 0 ? rest.slice(0, lastDot) : ''
      if (!validProfileIds.has(pid) || (keepBoardKeys.size > 0 && !keepBoardKeys.has(key))) {
        removeCraftStorage(key)
        removed += 1
      }
      else {
        // Re-compact oversized legacy board caches in place
        const raw = readCraftStorage(key)
        if (raw && raw.length > 400_000) {
          try {
            const parsed = JSON.parse(raw) as BoardSnapshot
            if (parsed && Array.isArray(parsed.cards))
              writeCraftStorage(key, JSON.stringify(compactBoardForCache(parsed)))
          }
          catch {
            removeCraftStorage(key)
            removed += 1
          }
        }
      }
    }
  }

  return removed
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

function createTimeoutController(timeoutMs: number, externalSignal?: AbortSignal): { controller: AbortController, cleanup: () => void } {
  const controller = new AbortController()
  const onExternalAbort = () => controller.abort(externalSignal?.reason)
  if (externalSignal) {
    if (externalSignal.aborted)
      controller.abort(externalSignal.reason)
    else
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`)), timeoutMs)
  return {
    controller,
    cleanup: () => {
      clearTimeout(timer)
      if (externalSignal)
        externalSignal.removeEventListener('abort', onExternalAbort)
    },
  }
}

async function apiRequest<T = any>(
  profile: ProjectsProfile,
  path: string,
  options: { method?: string, body?: unknown, signal?: AbortSignal, timeoutMs?: number } = {},
): Promise<T> {
  const base = normalizeBaseUrl(profile.url)
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  const { controller, cleanup } = createTimeoutController(timeoutMs, options.signal)

  const run = async (token: string) => fetch(`${base}${path}`, {
    method: options.method || 'GET',
    headers: {
      'Accept': 'application/json',
      'Authorization': `Bearer ${token}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    signal: controller.signal,
  })

  try {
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
  finally {
    cleanup()
  }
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

export async function fetchWorkspace(profile: ProjectsProfile, signal?: AbortSignal): Promise<WorkspaceBootstrap> {
  const data = await apiRequest<Omit<WorkspaceBootstrap, 'fetchedAt'>>(profile, '/api/workspace', { signal })
  const snapshot: WorkspaceBootstrap = {
    ...data,
    fetchedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  }
  saveCachedWorkspace(profile.id, snapshot)
  return snapshot
}

export async function fetchBoard(profile: ProjectsProfile, boardId: number, signal?: AbortSignal): Promise<BoardSnapshot> {
  const data = await apiRequest<Omit<BoardSnapshot, 'fetchedAt'>>(profile, `/api/boards/${boardId}?compact=1`, { signal })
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
  assignee_name?: string | null
  post_to_github?: boolean
  github_repo?: string
}): Promise<{ card: ProjectsCard, githubError?: string | null }> {
  return apiRequest(profile, `/api/boards/${boardId}/cards`, { method: 'POST', body: payload })
}

export async function fetchTeamBoards(profile: ProjectsProfile, ensureAll = false, signal?: AbortSignal): Promise<TeamBoardsPayload | null> {
  try {
    return await apiRequest<TeamBoardsPayload>(profile, `/api/team/boards${ensureAll ? '?ensure=1' : ''}`, { signal })
  }
  catch {
    return null
  }
}

export async function ensureMemberPersonalBoard(
  profile: ProjectsProfile,
  member: Pick<TeamMemberInfo, 'user_id' | 'name' | 'email'>,
  existingBoards: readonly ProjectsBoard[] = [],
): Promise<{ board: ProjectsBoard, columns?: ProjectsColumn[], created: boolean }> {
  const existing = matchMemberPersonalBoard(member, existingBoards)
  if (existing)
    return { board: existing, created: false }
  try {
    return await apiRequest<{ board: ProjectsBoard, columns: ProjectsColumn[], created: boolean }>(
      profile,
      `/api/team/members/${member.user_id}/board`,
      { method: 'POST', body: {} },
    )
  }
  catch {
    const cleanName = String(member.name || member.email || `Member ${member.user_id}`).trim()
    const prefix = cleanName.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || `M${member.user_id}`
    const res = await createBoard(profile, {
      name: `${cleanName}'s Board`,
      key_prefix: prefix,
      description: `Personal team board for ${cleanName}.`,
    })
    return { board: res.board, columns: res.columns, created: true }
  }
}

export async function fetchCardDetail(profile: ProjectsProfile, cardId: number, signal?: AbortSignal): Promise<CardDetailPayload> {
  return apiRequest(profile, `/api/cards/${cardId}`, { signal })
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
  return apiRequest(profile, '/api/cards/bulk', {
    method: 'POST',
    body: {
      ...payload,
      ids: payload.card_ids,
    },
  })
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
  return apiRequest(profile, '/api/github/connect', { method: 'POST', body: payload, timeoutMs: SYNC_REQUEST_TIMEOUT_MS })
}

export async function discoverGitHubRepos(profile: ProjectsProfile): Promise<{ ok: boolean, repos: ProjectsGitHubRepo[] }> {
  return apiRequest(profile, '/api/github/discover', { method: 'POST', body: {}, timeoutMs: SYNC_REQUEST_TIMEOUT_MS })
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
  return apiRequest(profile, '/api/github/sync', { method: 'POST', body: payload, timeoutMs: SYNC_REQUEST_TIMEOUT_MS })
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
