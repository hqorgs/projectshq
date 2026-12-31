import { loadBoardPages, sprintPercentage } from '../shared/board'
import { KeptAnswers } from '../shared/revalidate'
import type { BoardSummary, BulkResult, CardIdentity, CardType, RepoSync, SprintHistory, SyncSummary } from '../shared/contracts'
import {
  listCraftStorageKeys,
  notifyOtherWindows,
  onAppLifecycleChange,
  onDesktopMessage,
  openExternalUrl,
  openNativeSettingsWindow,
  purgeLegacyLocalStorageDuplicates,
  readCraftStorage,
  readSecureSecret,
  removeCraftStorage,
  removeSecureSecret,
  triggerHaptic,
  writeCraftStorage,
  writeCraftStorageAsync,
  writeSecureSecret,
} from './desktop-sync'

export { openExternalUrl, triggerHaptic }

export const DEFAULT_PROJECTSHQ_URL = 'https://projectshq.org'
const PROFILES_KEY = 'projectshq.native.profiles.v1'
const CACHE_PREFIX = 'projectshq.native.cache.v1.'
const CACHE_INDEX_KEY = 'projectshq.native.cacheIndex.v1'
const KEYCHAIN_NAMESPACE = 'projectshq.native.token.'
// Every project is kept, so opening one never waits for the server. What is written per
// board is what a window can show of each column, not the whole board.
const MAX_CACHED_BOARDS = 60
const MAX_CACHED_BOARD_CARDS = 250
const MAX_CACHED_COLUMN_CARDS = 40
const MAX_CACHED_DESC_LEN = 160
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000
const SYNC_REQUEST_TIMEOUT_MS = 45_000

export type CardPriority = 'urgent' | 'high' | 'medium' | 'low'
export type { CardType }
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
  sessionOnly?: boolean
  secretRef?: string
  activeTeamId?: number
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

export type ProjectsBoard = BoardSummary

export interface ProjectsColumn {
  id: number
  board_id: number
  name: string
  slug: string
  color?: string | null
  position: number
  wip_limit?: number | null
  state_category?: 'triage' | 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled' | null
  github_state_mapping?: 'open' | 'closed' | 'none' | string | null
  github_label?: string | null
  github_label_mapping?: string | null
}

export interface ProjectsWorkspaceLabel {
  id: number
  workspace_id: number
  name: string
  color: string
  description?: string | null
}

export interface ProjectsBoardTemplate {
  id: number
  board_id: number
  name: string
  title_prefix?: string | null
  description?: string | null
  default_priority: CardPriority | string
  default_card_type: CardType | string
  labels: Array<{ name: string, color: string }>
  checklist: string[]
}

export interface ProjectsSprint extends SprintHistory {
  id: number
  board_id: number
  name: string
  goal?: string | null
  status: 'planned' | 'active' | 'completed' | string
  start_date?: string | null
  end_date?: string | null
  starts_at?: string | null
  ends_at?: string | null
  completed_at?: string | null
  github_milestone_number?: number | null
}

export interface ProjectsCard extends CardIdentity {
  sprint_id?: number | null
  description?: string | null
  priority: CardPriority | string
  card_type: CardType | string
  story_points?: number | null
  assignee_name?: string | null
  assignee_avatar?: string | null
  due_date?: string | null
  position: number
  labels?: Array<string | { name: string, color?: string }>
  is_archived?: boolean
  github_repo?: string | null
  github_issue_number?: number | null
  github_state?: string | null
  github_is_pr?: boolean
  github_pr_number?: number | null
  github_pr_url?: string | null
  github_pr_state?: 'draft' | 'open' | 'merged' | 'closed' | null
  github_branch?: string | null
  parent_card_id?: number | null
  completed_at?: string | null
  checklist_total?: number
  checklist_done?: number
  comment_count?: number
  sub_issue_total?: number
  sub_issue_done?: number
  blocked_by_count?: number
  column_name?: string | null
  board_name?: string | null
  board_key_prefix?: string | null
  github_pr_review_state?: string | null
  github_ci_status?: string | null
  github_ci_url?: string | null
  snoozed_until?: string | null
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

export interface ProjectsCommentReaction {
  emoji: string
  count: number
  reacted: boolean
}

export interface ProjectsCardRelation {
  id: number
  relation_type: 'blocks' | 'blocked_by' | 'relates_to' | 'duplicate_of' | 'duplicated_by'
  direction?: 'outgoing' | 'incoming'
  card_id: number
  board_id: number
  card_key: string
  title: string
  priority: string
  column_id: number
}

export interface ProjectsComment {
  id: number
  card_id: number
  author_name: string
  body: string
  posted_to_github?: boolean
  github_comment_id?: number | null
  created_at?: string | null
  reactions?: ProjectsCommentReaction[]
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
  sync_interval_minutes?: number
  webhook_configured?: boolean
  auto_push_enabled?: boolean
  sync_prs?: boolean
  last_synced_at?: string | null
  last_sync_status?: string | null
  last_sync_summary?: string | null
  has_env_token?: boolean
  repos: ProjectsGitHubRepo[]
}

export interface ProjectsSavedView {
  id: number
  workspace_id: number
  board_id?: number | null
  owner_user_id: number
  is_shared: boolean
  name: string
  icon?: string | null
  filters: Record<string, any>
  display: Record<string, any>
}

export interface ProjectsCycleVelocity {
  cycles: Array<{
    id: number
    name: string
    start_date: string | null
    end_date: string | null
    committed_cards: number
    delivered_cards: number
    carried_cards: number
    committed_points: number
    delivered_points: number
    carried_points: number
  }>
  average_delivered_points: number
  average_delivered_cards: number
}

export interface ProjectsCycleInsights {
  sprint_id: number
  total_cards: number
  done_cards: number
  total_points: number
  done_points: number
  completion_rate: number
  unassigned_cards: number
  blocked_cards: number
  avg_cycle_time_hours: number | null
}

export interface ProjectsWorkspaceWebhook {
  id: number
  workspace_id: number
  name: string
  url: string
  events: string[]
  is_enabled: boolean
  last_delivery_status?: string | null
  last_delivered_at?: string | null
  secret?: string
  secret_preview?: string
}

export interface ProjectsGitHubWebhookDelivery {
  id: number
  delivery_id: string
  event_type: string
  repo_full_name?: string | null
  status: string
  error?: string | null
  received_at?: string | null
  processed_at?: string | null
}

export interface SearchFacets {
  priority?: string
  board_id?: number
  assignee_id?: number
  label?: string
  state_category?: string
  has_pr?: boolean
  due_before?: string
  due_after?: string
  include_archived?: boolean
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
  nextOffset?: number | null
  urgent_count: number
  done_count: number
  cards: ProjectsCard[]
}

export interface TeamBoardsPayload {
  team: WorkspaceBootstrap['team']
  members: TeamMemberBoardEntry[]
  created?: number[]
  existing?: number[]
  failed?: number[]
}

export interface ProjectsInboxItem {
  id: number
  board_id: number
  board_name: string
  board_color?: string | null
  card_id?: number | null
  card_key?: string | null
  card_title?: string | null
  action: string
  actor_name: string
  summary: string
  created_at: string
  unread?: boolean
  read_at?: string | null
  archived_at?: string | null
  snoozed_until?: string | null
  reason?: 'mention' | 'assigned' | 'comment' | 'activity'
}

export interface ProjectsInboxResponse {
  items: ProjectsInboxItem[]
  unreadCount: number
  lastSeenAt: string | null
}

export type MyIssuesTab = 'assigned' | 'created' | 'activity' | 'completed' | 'unassigned'

export interface ProjectsMyIssuesResponse {
  tab: MyIssuesTab
  cards?: ProjectsCard[]
  issues?: ProjectsCard[]
  counts: { assigned: number, created: number, activity: number, completed?: number, unassigned?: number }
}

export interface ProjectsStreamEvent {
  id?: number
  type: string
  workspaceId: number
  boardId?: number
  cardId?: number
  actorUserId?: number
  timestamp: string
}

export interface WorkspaceBootstrap {
  user: { id: number, name: string, email: string, avatar?: string | null, github_login?: string | null }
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
  /** How many open cards each column holds, on a copy that was saved without all of them. */
  columnCounts?: Record<number, number>
}

export interface ProjectsDeployment {
  id?: number
  environment?: string | null
  status?: string | null
  preview_url?: string | null
  commit_sha?: string | null
  synced_at?: string | null
}

export interface CardDetailPayload {
  card: ProjectsCard
  checklists: ProjectsChecklistItem[]
  comments: ProjectsComment[]
  activities?: ProjectsActivity[]
  relations?: ProjectsCardRelation[]
  sub_issues?: ProjectsCard[]
  deployments?: ProjectsDeployment[]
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
  cardKey?: string
  memberUserId?: number
  section?: 'overview' | 'board' | 'list' | 'sprints' | 'roadmap' | 'inbox' | 'triage' | 'my-issues' | 'team' | 'github'
  pane?: string
}

export function parseDeepLink(rawUrl: string): ParsedDeepLink | null {
  const clean = String(rawUrl || '').trim()
  if (!clean)
    return null
  try {
    const parsed = new URL(clean)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      const issueParam = parsed.searchParams.get('issue')?.trim()
      if (issueParam) {
        const numeric = Number(issueParam)
        if (Number.isFinite(numeric) && numeric > 0)
          return { kind: 'card', cardId: numeric }
        return { kind: 'card', cardKey: issueParam }
      }
      const pathSegs = parsed.pathname.split('/').filter(Boolean)
      const head = pathSegs[0]?.toLowerCase() || ''
      const rest = pathSegs[1] || ''
      if ((head === 'boards' || head === 'board') && rest) {
        const boardId = Number(rest)
        if (Number.isFinite(boardId) && boardId > 0)
          return { kind: 'board', boardId }
      }
      if ((head === 'issues' || head === 'issue' || head === 'cards' || head === 'card') && rest) {
        const cardId = Number(rest)
        if (Number.isFinite(cardId) && cardId > 0)
          return { kind: 'card', cardId }
        return { kind: 'card', cardKey: rest }
      }
      if (head === 'inbox' || head === 'triage' || head === 'sprints' || head === 'github' || head === 'roadmap' || head === 'team' || head === 'my-issues' || head === 'overview')
        return { kind: 'section', section: head }
    }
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
      return { kind: 'card', cardKey: arg }
    }
    if (target === 'team' && arg) {
      const memberUserId = Number(arg)
      if (Number.isFinite(memberUserId) && memberUserId > 0)
        return { kind: 'member', memberUserId }
    }
    if (target === 'section' || target === 'overview' || target === 'list' || target === 'sprints' || target === 'roadmap' || target === 'inbox' || target === 'triage' || target === 'my-issues' || target === 'team' || target === 'github') {
      const sec = (target === 'section' ? arg : target).toLowerCase()
      if (sec === 'overview' || sec === 'board' || sec === 'list' || sec === 'sprints' || sec === 'roadmap' || sec === 'inbox' || sec === 'triage' || sec === 'my-issues' || sec === 'team' || sec === 'github')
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
  if (ws.team && Array.isArray(ws.team.members))
    return ws.team.members.filter(m => m.status === 'active')
  if (ws.user) {
    return [{
      id: ws.user.id,
      user_id: ws.user.id,
      name: ws.user.name,
      email: ws.user.email,
      avatar: ws.user.avatar ?? ws.github?.account_avatar ?? null,
      role: ws.team?.role || 'owner',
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

  for (const card of cards) {
    if (card.assignee_user_id === member.user_id && card.assignee_avatar)
      return normalizeAvatarUrl(card.assignee_avatar)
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
  signal?: AbortSignal,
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
        signal,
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

  if (changed && !signal?.aborted)
    saveCachedAvatarMap(profileId, next)
  return next
}

export function matchMemberPersonalBoard(member: Pick<TeamMemberInfo, 'user_id' | 'name'>, boards: readonly ProjectsBoard[]): ProjectsBoard | null {
  const targetSlug = `member-${Number(member.user_id)}`
  return boards.find(b => b.member_user_id === member.user_id)
    ?? boards.find(b => b.member_user_id == null && b.slug === targetSlug)
    ?? null
}

export function cardBelongsToMember(card: ProjectsCard, member: Pick<TeamMemberInfo, 'user_id'>, personalBoardId?: number | null): boolean {
  return card.assignee_user_id === member.user_id || card.board_id === personalBoardId
}

export function assignmentFor(member: Pick<TeamMemberInfo, 'user_id' | 'name'> | null) {
  return { assignee_user_id: member?.user_id ?? null, assignee_name: member?.name ?? null }
}

export function readDraggedCardId(event: unknown, fallback: number | null): number | null {
  const data = event && typeof event === 'object' ? event as { data?: unknown, dragData?: unknown } : null
  const raw = data ? data.data ?? data.dragData : event
  const value = typeof raw === 'number' || typeof raw === 'string' ? Number(raw) : null
  return value != null && Number.isSafeInteger(value) && value > 0 ? value : fallback
}

export function cardTypeLabel(type: string | null | undefined): string {
  switch (String(type || '').toLowerCase()) {
    case 'bug':
      return 'Bug'
    case 'feature':
      return 'Feature'
    case 'epic':
      return 'Epic'
    case 'issue':
      return 'Issue'
    default:
      return 'Task'
  }
}

const cardHaystackCache = new WeakMap<ProjectsCard, string>()

function cardSearchHaystack(card: ProjectsCard): string {
  const cached = cardHaystackCache.get(card)
  if (cached !== undefined)
    return cached
  const labelsText = Array.isArray(card.labels) && card.labels.length > 0
    ? card.labels.map(l => typeof l === 'string' ? l : String((l as any)?.name || '')).join(' ')
    : ''
  const hay = `${card.card_key} ${card.title} ${card.description || ''} ${card.github_repo || ''} ${card.github_issue_number ? `#${card.github_issue_number}` : ''} ${card.assignee_name || ''} ${labelsText}`.toLowerCase()
  cardHaystackCache.set(card, hay)
  return hay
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
      const hay = cardSearchHaystack(card)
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

function cmpIso(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function sortCards(cards: readonly ProjectsCard[], mode: CardSortMode = 'position'): ProjectsCard[] {
  const list = [...cards]
  if (mode === 'priority') {
    list.sort((a, b) => {
      const diff = priorityRank(a.priority) - priorityRank(b.priority)
      return diff !== 0 ? diff : (Number(a.position || 0) - Number(b.position || 0))
    })
    return list
  }
  if (mode === 'points') {
    list.sort((a, b) => {
      const diff = Number(b.story_points || 0) - Number(a.story_points || 0)
      return diff !== 0 ? diff : priorityRank(a.priority) - priorityRank(b.priority)
    })
    return list
  }
  if (mode === 'due') {
    list.sort((a, b) => cmpIso(a.due_date || '9999-12-31', b.due_date || '9999-12-31'))
    return list
  }
  if (mode === 'updated') {
    list.sort((a, b) => cmpIso(b.updated_at || b.created_at || '', a.updated_at || a.created_at || ''))
    return list
  }
  list.sort((a, b) => {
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

export function selectSprint(list: readonly ProjectsSprint[], selected: number | null): ProjectsSprint | null {
  return list.find(s => s.id === selected) ?? list.find(s => s.status === 'active')
    ?? list.find(s => s.status === 'planned') ?? list[0] ?? null
}

export function isColumnClosed(col?: { state_category?: string | null, github_state_mapping?: string | null } | null): boolean {
  if (!col)
    return false
  if (col.state_category)
    return col.state_category === 'completed' || col.state_category === 'canceled'
  return String(col.github_state_mapping || '').toLowerCase() === 'closed'
}

export function computeSprintProgress(
  sprint: ProjectsSprint | null,
  cards: readonly ProjectsCard[],
  columns: readonly ProjectsColumn[],
): { totalCards: number, doneCards: number, totalPoints: number, donePoints: number, pct: number } {
  if (!sprint)
    return { totalCards: 0, doneCards: 0, totalPoints: 0, donePoints: 0, pct: 0 }
  const closedColIds = new Set(
    columns.filter(c => isColumnClosed(c)).map(c => Number(c.id)),
  )
  const sprintCards = cards.filter(c => !c.is_archived && Number(c.sprint_id) === Number(sprint.id))
  const historical = sprint.status === 'completed' && sprint.committed_cards != null
  const totalCards = historical ? Number(sprint.committed_cards) : sprintCards.length
  const doneCards = historical ? Number(sprint.delivered_cards ?? 0) : sprintCards.filter(c => closedColIds.has(Number(c.column_id))).length
  const totalPoints = historical ? Number(sprint.committed_points ?? 0) : sprintCards.reduce((sum, c) => sum + Number(c.story_points || 0), 0)
  const donePoints = historical ? Number(sprint.delivered_points ?? 0) : sprintCards
    .filter(c => closedColIds.has(Number(c.column_id)))
    .reduce((sum, c) => sum + Number(c.story_points || 0), 0)
  const pct = sprintPercentage(totalCards, doneCards, totalPoints, donePoints)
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
      ? (card.github_url ? `[#${card.github_issue_number}](${card.github_url})` : `#${card.github_issue_number}`)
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
    lines.push(`- GitHub Issue: ${input.card.github_repo}#${input.card.github_issue_number}${input.card.github_url ? ` (${input.card.github_url})` : ''}`)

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

type Credentials = Pick<ProjectsProfile, 'token' | 'refreshToken'>
const sessionSecrets = new Map<string, Credentials>()
const profileListeners = new Set<() => void>()
// Cache decrypted Keychain secrets per secureStorage handle (each secretRef is immutable once written),
// eliminating repeated synchronous macOS Keychain IPC on loadProfiles() / activeProfile() / updateProfileBoardId().
const keychainSecretCaches = new WeakMap<object, Map<string, Credentials>>()
let cachedProfilesRaw: string | null = null
let cachedProfilesCraft: unknown = null
let cachedProfilesStore: ProfileStore | null = null

function getKeychainCache(): Map<string, Credentials> | null {
  const sec = (globalThis as Record<string, any>).craft?.secureStorage
  if (!sec || typeof sec !== 'object')
    return null
  let map = keychainSecretCaches.get(sec)
  if (!map) {
    map = new Map<string, Credentials>()
    keychainSecretCaches.set(sec, map)
  }
  return map
}

function invalidateProfilesCache(): void {
  cachedProfilesRaw = null
  cachedProfilesCraft = null
  cachedProfilesStore = null
}

// Credentials belong to the account. Snapshots and outstanding work also
// belong to a team and must never be reused during a team change.
export function profileScope(profile: ProjectsProfile): string {
  const account = credentialScope(profile)
  return profile.activeTeamId ? `${account}.team-${profile.activeTeamId}` : account
}

function credentialScope(profile: ProjectsProfile): string {
  return `${encodeURIComponent(normalizeBaseUrl(profile.url))}.${profile.id}`
}

export function onProfileChange(listener: () => void): () => void {
  const stopMessage = onDesktopMessage((message) => {
    if (message.reason === 'profiles')
      listener()
  })
  const stopLifecycle = onAppLifecycleChange((phase) => {
    if (phase === 'active')
      listener()
  })
  profileListeners.add(listener)
  return () => {
    profileListeners.delete(listener)
    stopMessage()
    stopLifecycle()
  }
}

export function sameAccount(previous: ProjectsProfile | null, next: ProjectsProfile | null): boolean {
  return (previous && profileScope(previous)) === (next && profileScope(next))
}

function persistMetadata(store: ProfileStore, notify = true): void {
  const profiles = store.profiles.map((profile) => {
    const metadata: Partial<ProjectsProfile> = { ...profile }
    delete metadata.token
    delete metadata.refreshToken
    return metadata
  })
  const serialized = JSON.stringify({ activeId: store.activeId, profiles })
  writeCraftStorage(PROFILES_KEY, serialized)
  cachedProfilesRaw = serialized
  cachedProfilesCraft = (globalThis as Record<string, any>).craft ?? null
  cachedProfilesStore = store
  if (notify) {
    notifyOtherWindows({ type: 'projectshq:sync', reason: 'profiles', activeId: store.activeId })
    for (const listener of profileListeners)
      listener()
  }
}

function readProfile(p: ProjectsProfile): ProjectsProfile | null {
  const scope = credentialScope(p)
  if (p.secretRef) {
    if (!p.secretRef.startsWith(`${KEYCHAIN_NAMESPACE}${scope}.`))
      return null
    const kc = getKeychainCache()
    const cachedCreds = kc?.get(p.secretRef)
    if (cachedCreds)
      return { ...p, token: cachedCreds.token, refreshToken: cachedCreds.refreshToken }
    const raw = readSecureSecret(p.secretRef)
    if (!raw)
      return null
    try {
      const credentials = JSON.parse(raw) as Credentials
      if (!credentials.token)
        return null
      kc?.set(p.secretRef, credentials)
      return { ...p, token: credentials.token, refreshToken: credentials.refreshToken }
    }
    catch {
      return null
    }
  }
  if (p.sessionOnly) {
    const credentials = sessionSecrets.get(scope)
    return credentials ? { ...p, ...credentials } : null
  }
  // Scrub legacy plaintext immediately and keep the session live during migration.
  const token = readSecureSecret(`${KEYCHAIN_NAMESPACE}${p.id}`) || p.token
  if (!token)
    return null
  sessionSecrets.set(scope, { token, refreshToken: p.refreshToken })
  return { ...p, token, sessionOnly: true }
}

export function loadProfiles(): ProfileStore {
  try {
    const raw = readCraftStorage(PROFILES_KEY) || '{}'
    const craftRef = (globalThis as Record<string, any>).craft ?? null
    if (cachedProfilesStore && raw === cachedProfilesRaw && craftRef === cachedProfilesCraft)
      return cachedProfilesStore
    const parsed = JSON.parse(raw) as Partial<ProfileStore>
    const stored = Array.isArray(parsed.profiles) ? parsed.profiles : []
    const profiles = stored.filter(p => p?.id).map(readProfile).filter((p): p is ProjectsProfile => !!p)
    const activeId = profiles.find(p => p.id === parsed.activeId)?.id ?? profiles[0]?.id ?? ''
    const store = { activeId, profiles }
    const legacy = profiles.filter(p => p.sessionOnly && stored.some(old => old?.id === p.id && !old.sessionOnly && !old.secretRef))
    if (legacy.length || stored.some(p => p?.token || p?.refreshToken)) {
      persistMetadata(store, false)
      for (const profile of legacy)
        void migrateLegacySession(profile)
    }
    else {
      cachedProfilesRaw = raw
      cachedProfilesCraft = craftRef
      cachedProfilesStore = store
    }
    return store
  }
  catch {
    return { activeId: '', profiles: [] }
  }
}

async function secureProfile(profile: ProjectsProfile): Promise<ProjectsProfile> {
  const scope = credentialScope(profile)
  const key = `${KEYCHAIN_NAMESPACE}${scope}.${Date.now()}.${Math.random().toString(36).slice(2)}`
  const credentials = { token: profile.token, refreshToken: profile.refreshToken }
  if (await writeSecureSecret(key, JSON.stringify(credentials))) {
    getKeychainCache()?.set(key, credentials)
    return { ...profile, secretRef: key, sessionOnly: false }
  }
  await removeSecureSecret(key)
  return { ...profile, secretRef: undefined, sessionOnly: true }
}

function commitProfile(profile: ProjectsProfile, previous?: ProjectsProfile): void {
  const scope = credentialScope(profile)
  if (profile.sessionOnly)
    sessionSecrets.set(scope, { token: profile.token, refreshToken: profile.refreshToken })
  else
    sessionSecrets.delete(scope)
  if (previous?.secretRef && previous.secretRef !== profile.secretRef) {
    getKeychainCache()?.delete(previous.secretRef)
    void removeSecureSecret(previous.secretRef)
  }
}

async function migrateLegacySession(profile: ProjectsProfile): Promise<void> {
  const scope = credentialScope(profile)
  const session = sessionSecrets.get(scope)
  const secured = await secureProfile(profile)
  if (!secured.secretRef)
    return
  // Sign-out, a new login or a board switch may have happened during Keychain I/O.
  const store = loadProfiles()
  const current = store.profiles.find(p => credentialScope(p) === scope)
  if (!current?.sessionOnly || !session || sessionSecrets.get(scope) !== session) {
    await removeSecureSecret(secured.secretRef)
    return
  }
  const migrated = { ...current, secretRef: secured.secretRef, sessionOnly: false }
  commitProfile(migrated)
  persistMetadata({ ...store, profiles: store.profiles.map(p => p === current ? migrated : p) })
}

export async function saveProfiles(store: ProfileStore): Promise<void> {
  const profiles = await Promise.all(store.profiles.map(secureProfile))
  for (const profile of profiles)
    commitProfile(profile, store.profiles.find(p => p.id === profile.id))
  persistMetadata({ ...store, profiles })
}

export function activeProfile(): ProjectsProfile | null {
  const store = loadProfiles()
  if (!store.profiles.length)
    return null
  return store.profiles.find(p => p.id === store.activeId) ?? store.profiles[0] ?? null
}

export async function upsertProfile(profile: ProjectsProfile): Promise<ProfileStore> {
  const secured = await secureProfile(profile)
  const store = loadProfiles()
  const previous = store.profiles.find(p => p.id === profile.id || (p.url === profile.url && p.email.toLowerCase() === profile.email.toLowerCase()))
  commitProfile(secured, previous)
  if (previous && previous.id !== profile.id) {
    sessionSecrets.delete(credentialScope(previous))
    void clearProfileCaches(previous.id)
  }
  const updated = { activeId: secured.id, profiles: [secured, ...store.profiles.filter(p => p !== previous)] }
  persistMetadata(updated)
  return updated
}

export function selectProfile(id: string): ProjectsProfile | null {
  const store = loadProfiles()
  const picked = store.profiles.find(p => p.id === id) ?? null
  if (!picked)
    return null
  persistMetadata({ activeId: picked.id, profiles: store.profiles })
  return picked
}

export function selectTeam(profile: ProjectsProfile, teamId?: number): ProjectsProfile | null {
  const store = loadProfiles()
  const current = store.profiles.find(p => p.id === store.activeId)
  if (!current || !sameAccount(current, profile))
    return null
  const updated = { ...current, activeTeamId: teamId, activeBoardId: undefined }
  cancelProfileRequests(current)
  persistMetadata({ ...store, profiles: store.profiles.map(p => p === current ? updated : p) })
  return updated
}

export function updateProfileBoardId(profileId: string, boardId: number): void {
  const store = loadProfiles()
  const cur = store.profiles.find(p => p.id === profileId)
  if (!cur || Number(cur.activeBoardId) === Number(boardId))
    return
  const next = store.profiles.map(p => p.id === profileId ? { ...p, activeBoardId: boardId } : p)
  persistMetadata({ activeId: store.activeId, profiles: next }, store.activeId === profileId)
}

export function removeProfile(id: string): ProfileStore {
  const store = loadProfiles()
  const next = store.profiles.filter(p => p.id !== id)
  const activeId = store.activeId === id ? (next[0]?.id || '') : store.activeId
  const updated: ProfileStore = { activeId, profiles: next }
  const previous = store.profiles.find(p => p.id === id)
  if (previous) {
    sessionSecrets.delete(credentialScope(previous))
    if (previous.secretRef) {
      getKeychainCache()?.delete(previous.secretRef)
      void removeSecureSecret(previous.secretRef)
    }
  }
  invalidateProfilesCache()
  void removeSecureSecret(`${KEYCHAIN_NAMESPACE}${id}`)
  void clearProfileCaches(id)
  persistMetadata(updated)
  return updated
}

export function openProjectsSettings(pane?: string): boolean {
  return openNativeSettingsWindow('ProjectsHQ', pane)
}

let cachedBoardIndexCraft: unknown = null
let cachedBoardIndex: string[] | null = null

function readCacheIndex(): string[] {
  const craftRef = (globalThis as Record<string, any>).craft ?? null
  if (cachedBoardIndex && craftRef === cachedBoardIndexCraft)
    return cachedBoardIndex
  const raw = readCraftStorage(CACHE_INDEX_KEY)
  if (!raw) {
    cachedBoardIndexCraft = craftRef
    cachedBoardIndex = []
    return cachedBoardIndex
  }
  try {
    const parsed = JSON.parse(raw)
    cachedBoardIndexCraft = craftRef
    cachedBoardIndex = Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : []
    return cachedBoardIndex
  }
  catch {
    cachedBoardIndexCraft = craftRef
    cachedBoardIndex = []
    return cachedBoardIndex
  }
}

function writeCacheIndex(keys: string[]): void {
  cachedBoardIndexCraft = (globalThis as Record<string, any>).craft ?? null
  cachedBoardIndex = keys
  writeCraftStorageAsync(CACHE_INDEX_KEY, JSON.stringify(keys))
}

/**
 * Strips bulky multi-KB GitHub markdown bodies and redundant raw JSON columns
 * before persisting snapshots into NSUserDefaults so plist size stays < 300 KB
 * instead of ballooning to tens of megabytes.
 */
export function compactBoardForCache(data: BoardSnapshot): BoardSnapshot {
  const counts: Record<number, number> = {}
  const shown = data.cards.filter((card) => {
    if (card.is_archived)
      return false
    counts[card.column_id] = (counts[card.column_id] ?? 0) + 1
    return counts[card.column_id]! <= MAX_CACHED_COLUMN_CARDS
  }).slice(0, MAX_CACHED_BOARD_CARDS)
  const columnCounts = data.columnCounts ?? (shown.length < data.cards.length ? counts : undefined)
  const compactCards: ProjectsCard[] = shown.map(c => ({
    id: c.id,
    revision: c.revision,
    assignee_user_id: c.assignee_user_id,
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
    ...(c.assignee_avatar ? { assignee_avatar: c.assignee_avatar } : {}),
    due_date: c.due_date ?? null,
    position: c.position,
    ...(Array.isArray(c.labels) && c.labels.length ? { labels: c.labels.slice(0, 6) } : {}),
    is_archived: Boolean(c.is_archived),
    ...(c.parent_card_id != null ? { parent_card_id: c.parent_card_id } : {}),
    ...(c.completed_at ? { completed_at: c.completed_at } : {}),
    ...(c.github_repo ? { github_repo: c.github_repo } : {}),
    ...(c.github_issue_number != null ? { github_issue_number: c.github_issue_number } : {}),
    ...(c.github_url ? { github_url: c.github_url } : {}),
    ...(c.github_state ? { github_state: c.github_state } : {}),
    ...(c.github_is_pr ? { github_is_pr: true } : {}),
    ...(c.github_pr_number != null ? { github_pr_number: c.github_pr_number } : {}),
    ...(c.github_pr_url ? { github_pr_url: c.github_pr_url } : {}),
    ...(c.github_pr_state ? { github_pr_state: c.github_pr_state } : {}),
    ...(c.github_pr_review_state ? { github_pr_review_state: c.github_pr_review_state } : {}),
    ...(c.github_ci_status ? { github_ci_status: c.github_ci_status } : {}),
    ...(c.github_ci_url ? { github_ci_url: c.github_ci_url } : {}),
    ...(c.github_branch ? { github_branch: c.github_branch } : {}),
    ...(c.checklist_total ? { checklist_total: c.checklist_total, checklist_done: c.checklist_done ?? 0 } : {}),
    ...(c.comment_count ? { comment_count: c.comment_count } : {}),
    ...(c.sub_issue_total ? { sub_issue_total: c.sub_issue_total, sub_issue_done: c.sub_issue_done ?? 0 } : {}),
    ...(c.blocked_by_count ? { blocked_by_count: c.blocked_by_count } : {}),
    ...(c.updated_at ? { updated_at: c.updated_at } : {}),
  }))
  return {
    board: data.board,
    columns: data.columns,
    cards: compactCards,
    sprints: data.sprints,
    fetchedAt: data.fetchedAt,
    ...(columnCounts ? { columnCounts } : {}),
  }
}

/** How many cards a snapshot stands for, counting the ones a saved copy left out. */
export function boardCardCount(data: BoardSnapshot): number {
  return data.columnCounts
    ? Object.values(data.columnCounts).reduce((sum, count) => sum + count, 0)
    : data.cards.length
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

const memoryWorkspaceCache = new Map<string, WorkspaceBootstrap>()
const memoryBoardCache = new Map<string, BoardSnapshot>()
const memorySectionCache = new Map<string, unknown>()
/** What each board's saved copy says, so one that has not changed is not written again. */
const writtenBoards = new Map<string, string>()
const writtenSections = new Map<string, string>()

export function compactCardSummary(c: ProjectsCard): ProjectsCard {
  return {
    id: c.id,
    revision: c.revision,
    assignee_user_id: c.assignee_user_id,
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
    ...(c.assignee_avatar ? { assignee_avatar: c.assignee_avatar } : {}),
    due_date: c.due_date ?? null,
    position: c.position,
    ...(Array.isArray(c.labels) && c.labels.length ? { labels: c.labels.slice(0, 6) } : {}),
    is_archived: Boolean(c.is_archived),
    ...(c.board_name ? { board_name: c.board_name } : {}),
    ...(c.column_name ? { column_name: c.column_name } : {}),
    ...(c.github_repo ? { github_repo: c.github_repo } : {}),
    ...(c.github_issue_number != null ? { github_issue_number: c.github_issue_number } : {}),
    ...(c.github_url ? { github_url: c.github_url } : {}),
    ...(c.updated_at ? { updated_at: c.updated_at } : {}),
  }
}

export function saveCachedSection<T>(profileId: string, section: string, data: T): void {
  const key = `${CACHE_PREFIX}sec.${section}.${profileId}`
  memorySectionCache.set(key, data)
  try {
    const serialized = JSON.stringify(data)
    if (writtenSections.get(key) !== serialized) {
      writtenSections.set(key, serialized)
      writeCraftStorageAsync(key, serialized)
    }
  }
  catch {}
}

export function loadCachedSection<T>(profileId: string, section: string): T | null {
  const key = `${CACHE_PREFIX}sec.${section}.${profileId}`
  if (memorySectionCache.has(key))
    return memorySectionCache.get(key) as T
  const raw = readCraftStorage(key)
  if (!raw)
    return null
  try {
    const parsed = JSON.parse(raw) as T
    memorySectionCache.set(key, parsed)
    writtenSections.set(key, raw)
    return parsed
  }
  catch {
    return null
  }
}

function boardFingerprint(compact: BoardSnapshot): string {
  return JSON.stringify({ ...compact, fetchedAt: '' })
}

export function saveCachedWorkspace(profileId: string, data: WorkspaceBootstrap): void {
  const compact = compactWorkspaceForCache(data)
  memoryWorkspaceCache.set(profileId, compact)
  writeCraftStorageAsync(`${CACHE_PREFIX}ws.${profileId}`, JSON.stringify(compact))
}

export function loadCachedWorkspace(profileId: string): WorkspaceBootstrap | null {
  const inMem = memoryWorkspaceCache.get(profileId)
  if (inMem)
    return inMem
  const raw = readCraftStorage(`${CACHE_PREFIX}ws.${profileId}`)
  if (!raw)
    return null
  try {
    const parsed = JSON.parse(raw) as WorkspaceBootstrap
    memoryWorkspaceCache.set(profileId, parsed)
    return parsed
  }
  catch {
    return null
  }
}

export function saveCachedBoard(profileId: string, boardId: number, data: BoardSnapshot): void {
  const key = `${CACHE_PREFIX}board.${profileId}.${boardId}`
  // Keep the full snapshot in memory for 0ms board switching without losing >250 cards,
  // while persisting the compacted snapshot asynchronously off the main thread.
  memoryBoardCache.delete(key)
  memoryBoardCache.set(key, data)
  if (memoryBoardCache.size > MAX_CACHED_BOARDS) {
    const oldest = memoryBoardCache.keys().next().value
    if (oldest)
      memoryBoardCache.delete(oldest)
  }
  const compact = compactBoardForCache(data)
  const fingerprint = boardFingerprint(compact)
  if (writtenBoards.get(key) !== fingerprint) {
    writtenBoards.set(key, fingerprint)
    writeCraftStorageAsync(key, JSON.stringify(compact))
  }
  const currentIndex = readCacheIndex()
  if (currentIndex[0] !== key) {
    const index = currentIndex.filter(k => k !== key)
    index.unshift(key)
    while (index.length > MAX_CACHED_BOARDS) {
      const evicted = index.pop()
      if (evicted) {
        writtenBoards.delete(evicted)
        removeCraftStorage(evicted)
      }
    }
    writeCacheIndex(index)
  }
}

export function loadCachedBoard(profileId: string, boardId: number): BoardSnapshot | null {
  const key = `${CACHE_PREFIX}board.${profileId}.${boardId}`
  const inMem = memoryBoardCache.get(key)
  if (inMem)
    return inMem
  const raw = readCraftStorage(key)
  if (!raw)
    return null
  try {
    const parsed = JSON.parse(raw) as BoardSnapshot
    memoryBoardCache.set(key, parsed)
    writtenBoards.set(key, boardFingerprint(parsed))
    return parsed
  }
  catch {
    return null
  }
}

export async function clearProfileCaches(profileId?: string): Promise<number> {
  if (!profileId) {
    memoryWorkspaceCache.clear()
    memoryBoardCache.clear()
    memorySectionCache.clear()
  }
  else {
    memoryWorkspaceCache.delete(profileId)
    for (const k of [...memoryBoardCache.keys()]) {
      if (k.startsWith(`${CACHE_PREFIX}board.${profileId}.`))
        memoryBoardCache.delete(k)
    }
    for (const k of [...memorySectionCache.keys()]) {
      if (k.endsWith(`.${profileId}`))
        memorySectionCache.delete(k)
    }
  }
  for (const key of [...writtenBoards.keys()]) {
    if (!profileId || key.startsWith(`${CACHE_PREFIX}board.${profileId}.`))
      writtenBoards.delete(key)
  }
  for (const key of [...writtenSections.keys()]) {
    if (!profileId || key.endsWith(`.${profileId}`))
      writtenSections.delete(key)
  }
  purgeLegacyLocalStorageDuplicates()
  keptAnswers.forget(profileId ? `${profileId} ` : '')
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
    cachedBoardIndex = null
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
  const validProfileIds = new Set(store.profiles.map(profileScope))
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
    if (key.startsWith(`${CACHE_PREFIX}sec.`)) {
      const rest = key.slice(`${CACHE_PREFIX}sec.`.length)
      const firstDot = rest.indexOf('.')
      const pid = firstDot > 0 ? rest.slice(firstDot + 1) : ''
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

interface RefreshFlight {
  controller: AbortController
  waiters: number
  pending: Promise<ProjectsProfile | null>
}
const refreshes = new Map<string, RefreshFlight>()

function matchingProfile(profile: ProjectsProfile): ProjectsProfile | undefined {
  return loadProfiles().profiles.find(p => profileScope(p) === profileScope(profile) && p.email === profile.email)
}

interface AuthResponse {
  access_token?: string
  token?: string
  refresh_token?: string
  error?: string
  message?: string
}

async function postAuth(
  base: string,
  path: '/login' | '/register' | '/auth/refresh',
  body: Record<string, unknown>,
  externalSignal?: AbortSignal,
): Promise<{ ok: boolean, data: AuthResponse }> {
  const { controller, cleanup } = createTimeoutController(DEFAULT_REQUEST_TIMEOUT_MS, externalSignal)
  const options = { credentials: 'omit', redirect: 'error', signal: controller.signal } as const
  try {
    // Stacks seeds its double-submit cookie on safe requests. Older self-hosted
    // servers may not have the summary endpoint or require a CSRF token.
    const summary = await fetch(`${base}/api/v1/summary`, { ...options, headers: { Accept: 'application/json' } })
    if (summary.redirected || (summary.status >= 300 && summary.status < 400))
      throw new Error('The server redirected the connection. Check the server URL.')
    if (!summary.ok && summary.status !== 404)
      throw new Error(`Could not reach the sign-in server (${summary.status}). Try again later.`)

    // Craft combines Set-Cookie values. Forward only the token, never a web session.
    const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Accept': 'application/json' }
    const cookies = summary.headers.get('set-cookie') ?? ''
    const token = /(?:^|,\s*)X-CSRF-Token=([a-f0-9]{64})(?=[;,]|$)/i.exec(cookies)?.[1]
    if (summary.ok && token) {
      headers.Cookie = 'X-CSRF-Token=' + token
      headers['X-CSRF-Token'] = token
    }
    const res = await fetch(base + path, { ...options, method: 'POST', headers, body: JSON.stringify(body) })
    if (res.redirected)
      throw new Error('The server redirected the connection. Check the server URL.')
    const data = await res.json().catch(() => null) as AuthResponse | null
    if (controller.signal.aborted)
      throw controller.signal.reason ?? new Error('Request cancelled')
    return { ok: res.ok, data: data ?? {} }
  }
  finally {
    cleanup()
  }
}

async function renew(profile: ProjectsProfile, signal: AbortSignal): Promise<ProjectsProfile | null> {
  const { ok, data } = await postAuth(normalizeBaseUrl(profile.url), '/auth/refresh', { refresh_token: profile.refreshToken }, signal)
  if (!ok || signal.aborted)
    return null
  const token = String(data.access_token || data.token || '').trim()
  if (!token || signal.aborted)
    return null
  const secured = await secureProfile({ ...profile, token, refreshToken: data.refresh_token || profile.refreshToken })
  // Signing out, switching accounts or a later login may have happened during either await.
  const store = loadProfiles()
  const current = store.profiles.find(p => profileScope(p) === profileScope(profile) && p.email === profile.email)
  if (signal.aborted || !current || current.token !== profile.token || current.refreshToken !== profile.refreshToken) {
    if (secured.secretRef)
      void removeSecureSecret(secured.secretRef)
    return null
  }
  const updated = { ...current, token, refreshToken: secured.refreshToken, secretRef: secured.secretRef, sessionOnly: secured.sessionOnly }
  commitProfile(updated, current)
  persistMetadata({ activeId: store.activeId, profiles: store.profiles.map(p => p === current ? updated : p) })
  return updated
}

async function refreshAccessToken(profile: ProjectsProfile, signal: AbortSignal): Promise<ProjectsProfile | null> {
  const current = matchingProfile(profile)
  if (!current || signal.aborted)
    return null
  if (current.token !== profile.token)
    return current
  const key = profileScope(profile)
  let flight = refreshes.get(key)
  if (!flight) {
    const controller = new AbortController()
    const pending = renew(current, controller.signal).finally(() => {
      if (refreshes.get(key)?.controller === controller)
        refreshes.delete(key)
    })
    flight = { controller, pending, waiters: 0 }
    refreshes.set(key, flight)
  }
  flight.waiters++
  let cancel: () => void = () => {}
  try {
    const aborted = new Promise<null>((resolve) => {
      cancel = () => resolve(null)
      signal.addEventListener('abort', cancel, { once: true })
    })
    return await Promise.race([flight.pending, aborted])
  }
  finally {
    signal.removeEventListener('abort', cancel)
    if (--flight.waiters === 0 && signal.aborted) {
      flight.controller.abort()
      if (refreshes.get(key) === flight)
        refreshes.delete(key)
    }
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

export class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

const pendingRequests = new Map<AbortController, string>()
const keptAnswers = new KeptAnswers()

export function cancelProfileRequests(profile: ProjectsProfile): void {
  for (const [controller, scope] of pendingRequests) {
    if (scope === profileScope(profile))
      controller.abort()
  }
  keptAnswers.forget(`${profileScope(profile)} `)
}

async function apiRequest<T>(
  profile: ProjectsProfile,
  path: string,
  options: { method?: string, body?: unknown, signal?: AbortSignal, timeoutMs?: number } = {},
): Promise<T> {
  const base = normalizeBaseUrl(profile.url)
  const registered = matchingProfile(profile)
  const source = registered ?? profile
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  const { controller, cleanup } = createTimeoutController(timeoutMs, options.signal)

  pendingRequests.set(controller, profileScope(profile))
  const reading = !options.method || options.method === 'GET'
  const answerKey = `${profileScope(profile)} ${profile.activeTeamId ?? ''} ${path}`
  const kept = reading ? keptAnswers.get(answerKey) : undefined
  const run = async (token: string) => fetch(`${base}${path}`, {
    method: options.method || 'GET',
    headers: {
      'Accept': 'application/json',
      'Authorization': `Bearer ${token}`,
      ...(profile.activeTeamId ? { 'X-ProjectsHQ-Team': String(profile.activeTeamId) } : {}),
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(kept ? { 'If-None-Match': kept.etag } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    signal: controller.signal,
  })

  try {
    let res = await run(source.token)
    if (res.status === 401 && source.refreshToken) {
      const refreshed = await refreshAccessToken(source, controller.signal)
      if (refreshed)
        res = await run(refreshed.token)
    }

    const unchanged = res.status === 304 ? kept : undefined
    const data = res.status === 204 && options.method === 'DELETE'
      ? { ok: true }
      : unchanged ? unchanged.data as Record<string, any> : await res.json().catch(() => null) as Record<string, any> | null
    if (controller.signal.aborted)
      throw controller.signal.reason ?? new Error('Request cancelled')
    if (registered && !matchingProfile(profile))
      throw new Error('Account removed.')
    if (!res.ok && !unchanged)
      throw new RequestError(String(data?.error || data?.message || `Request failed (${res.status})`), res.status)
    if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length)
      throw new RequestError(`Invalid JSON response (${res.status})`, res.status)
    if (reading && !unchanged)
      keptAnswers.keep(answerKey, res.headers?.get?.('etag'), data)
    return data as T
  }
  finally {
    pendingRequests.delete(controller)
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
  const { ok, data } = await postAuth(base, '/login', {
    email: input.email.trim(),
    password: input.password,
    remember: true,
  })
  if (!ok)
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
    name: tempProfile.name || workspace.user.name || workspace.user.email,
    userName: workspace.user.name,
    workspaceName: workspace.workspace.name,
    activeTeamId: workspace.team?.id,
    activeBoardId: workspace.boards.find(board => !board.member_user_id)?.id,
  }
  const saved = await upsertProfile(finalProfile)
  return { profile: saved.profiles[0]!, workspace }
}

export async function registerAccount(input: {
  url: string
  name: string
  email: string
  password: string
}): Promise<{ profile: ProjectsProfile, workspace: WorkspaceBootstrap }> {
  const base = normalizeBaseUrl(input.url)
  const { ok, data } = await postAuth(base, '/register', {
    name: input.name.trim(),
    email: input.email.trim(),
    password: input.password,
  })
  if (!ok)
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
    name: workspace.user.name || tempProfile.name,
    userName: workspace.user.name,
    workspaceName: workspace.workspace.name,
    activeTeamId: workspace.team?.id,
    activeBoardId: workspace.boards.find(board => !board.member_user_id)?.id,
  }
  const saved = await upsertProfile(finalProfile)
  return { profile: saved.profiles[0]!, workspace }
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
    name: tempProfile.name || workspace.user.name || workspace.user.email,
    email: workspace.user.email,
    userName: workspace.user.name,
    workspaceName: workspace.workspace.name,
    activeTeamId: workspace.team?.id,
    activeBoardId: workspace.boards.find(board => !board.member_user_id)?.id,
  }
  const saved = await upsertProfile(finalProfile)
  return { profile: saved.profiles[0]!, workspace }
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

// An unchanged answer is the same object, and gives the same snapshot without
// writing the disk cache again.
const snapshots = new WeakMap<object, object>()

function snapshotOf<T extends object>(data: object, build: () => T): T {
  const known = snapshots.get(data) as T | undefined
  if (known)
    return known
  const snapshot = build()
  snapshots.set(data, snapshot)
  return snapshot
}

export async function fetchWorkspace(profile: ProjectsProfile, signal?: AbortSignal): Promise<WorkspaceBootstrap> {
  const data = await apiRequest<Omit<WorkspaceBootstrap, 'fetchedAt'>>(profile, '/api/workspace', { signal })
  if (!data.workspace?.id || !data.user?.id || !Array.isArray(data.boards) || !Array.isArray(data.github?.repos))
    throw new RequestError('Invalid workspace response.', 200)
  if (profile.activeTeamId && data.team?.id !== profile.activeTeamId)
    throw new RequestError('Server returned a different team. Refresh your team list.', 403)
  return snapshotOf(data, () => {
    const snapshot: WorkspaceBootstrap = { ...data, fetchedAt: new Date().toISOString() }
    saveCachedWorkspace(profileScope(profile), snapshot)
    return snapshot
  })
}

export async function fetchBoard(profile: ProjectsProfile, boardId: number, signal?: AbortSignal): Promise<BoardSnapshot> {
  const data = await loadBoardPages(boardId, url => apiRequest<Omit<BoardSnapshot, 'fetchedAt'>>(profile, url, { signal }), { limit: 1500 })
  return snapshotOf(data, () => {
    const snapshot: BoardSnapshot = { ...data, fetchedAt: new Date().toISOString() }
    saveCachedBoard(profileScope(profile), boardId, snapshot)
    return snapshot
  })
}

export async function createBoard(profile: ProjectsProfile, payload: { name: string, key_prefix?: string, description?: string, color?: string, default_view?: string }): Promise<{ board: ProjectsBoard, columns: ProjectsColumn[] }> {
  return apiRequest(profile, '/api/boards', { method: 'POST', body: payload })
}

export async function updateBoard(profile: ProjectsProfile, boardId: number, payload: { name?: string, description?: string | null, color?: string, default_view?: string, github_repo_full_name?: string | null }): Promise<{ board: ProjectsBoard }> {
  return apiRequest(profile, `/api/boards/${boardId}`, { method: 'PATCH', body: payload })
}

export async function archiveBoard(profile: ProjectsProfile, boardId: number): Promise<{ ok: boolean }> {
  return apiRequest(profile, `/api/boards/${boardId}`, { method: 'DELETE' })
}

export async function createColumn(profile: ProjectsProfile, boardId: number, payload: { name: string, color?: string, wip_limit?: number | null, state_category?: 'triage' | 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled', github_state_mapping?: 'open' | 'closed' | 'none', github_label_mapping?: string | null }): Promise<{ column: ProjectsColumn }> {
  return apiRequest(profile, `/api/boards/${boardId}/columns`, { method: 'POST', body: payload })
}

export async function updateColumn(profile: ProjectsProfile, columnId: number, payload: { name?: string, color?: string, wip_limit?: number | null, state_category?: 'triage' | 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled', github_state_mapping?: 'open' | 'closed' | 'none', github_label_mapping?: string | null }): Promise<{ column: ProjectsColumn }> {
  return apiRequest(profile, `/api/columns/${columnId}`, { method: 'PATCH', body: payload })
}

export async function reorderBoardColumns(profile: ProjectsProfile, boardId: number, columnIds: number[]): Promise<{ ok: boolean, columns: ProjectsColumn[] }> {
  return apiRequest(profile, `/api/boards/${boardId}/columns/reorder`, { method: 'POST', body: { column_ids: columnIds } })
}

export async function deleteColumn(profile: ProjectsProfile, columnId: number): Promise<{ ok: boolean }> {
  return apiRequest(profile, `/api/columns/${columnId}`, { method: 'DELETE' })
}

export async function createCard(profile: ProjectsProfile, boardId: number, payload: {
  title: string
  description?: string
  column_id?: number
  priority?: CardPriority | string
  card_type?: CardType | string
  story_points?: number | null
  due_date?: string | null
  labels?: Array<{ name: string, color: string }>
  sprint_id?: number | null
  parent_card_id?: number | null
  template_id?: number | null
  checklist?: string[]
  assignee_name?: string | null
  assignee_user_id?: number | null
  post_to_github?: boolean
  github_repo?: string
}): Promise<{ card: ProjectsCard, githubError?: string | null }> {
  return apiRequest(profile, `/api/boards/${boardId}/cards`, { method: 'POST', body: payload })
}

export async function fetchTeamBoards(profile: ProjectsProfile, ensureAll = false, signal?: AbortSignal, offset = 0): Promise<TeamBoardsPayload> {
  const url = '/api/team/boards' + (offset > 0 ? '?offset=' + offset : '')
  return apiRequest(profile, url, { method: ensureAll ? 'POST' : 'GET', signal })
}

export async function ensureMemberPersonalBoard(
  profile: ProjectsProfile,
  member: Pick<TeamMemberInfo, 'user_id' | 'name' | 'email'>,
  existingBoards: readonly ProjectsBoard[] = [],
): Promise<{ board: ProjectsBoard, columns?: ProjectsColumn[], created: boolean }> {
  const existing = matchMemberPersonalBoard(member, existingBoards)
  if (existing)
    return { board: existing, created: false }
  return apiRequest(profile, `/api/team/members/${member.user_id}/board`, { method: 'POST', body: {} })
}

// A pre-revision server can still supply full text for a read-only inspector.
export async function inspectCard(profile: ProjectsProfile, cardId: number, signal?: AbortSignal): Promise<CardDetailPayload> {
  const detail = await apiRequest<CardDetailPayload>(profile, `/api/cards/${cardId}`, { signal })
  if (detail.card?.id !== cardId || typeof detail.card.title !== 'string' || !('description' in detail.card)
    || (detail.card.description != null && typeof detail.card.description !== 'string')
    || (detail.card.revision != null && (!Number.isSafeInteger(detail.card.revision) || detail.card.revision < 1)))
    throw new Error('Full card details unavailable. Refresh and try again.')
  return detail
}

export async function fetchCardDetail(profile: ProjectsProfile, cardId: number, signal?: AbortSignal): Promise<CardDetailPayload> {
  const detail = await inspectCard(profile, cardId, signal)
  if (detail.card.revision == null)
    throw new Error('Update the ProjectsHQ server to enable card editing.')
  return detail
}

export function parseStoryPoints(input: string): number | null {
  if (!input.trim())
    return null
  const points = Number(input)
  if (!Number.isFinite(points) || points < 0)
    throw new Error('Enter a non-negative estimate or leave points blank.')
  return points
}

export function cardEditPatch(cardId: number, detail: ProjectsCard | null, draft: { title: string, description: string, points: string }) {
  if (!detail || detail.id !== cardId || detail.revision == null)
    return null
  const title = draft.title.trim()
  if (!title)
    throw new Error('Enter a card title.')
  const points = parseStoryPoints(draft.points)
  return {
    revision: detail.revision,
    ...(title !== detail.title.trim() ? { title } : {}),
    ...(draft.description !== (detail.description ?? '') ? { description: draft.description } : {}),
    ...(points !== (detail.story_points ?? null) ? { story_points: points } : {}),
  }
}

export function cardRevision(card: ProjectsCard): number {
  if (card.revision == null)
    throw new Error('Refresh to load the latest revision.')
  return card.revision
}

export async function updateCard(profile: ProjectsProfile, cardId: number, payload: Partial<{
  title: string
  description: string
  priority: string
  card_type: string
  story_points: number | null
  due_date: string | null
  labels: Array<{ name: string, color: string }>
  column_id: number
  sprint_id: number | null
  parent_card_id: number | null
  assignee_name: string | null
  assignee_user_id: number | null
  // Omission follows workspace defaults. True suppresses this edit only.
  skip_github_push: boolean
}> & { revision: number }): Promise<{ card: ProjectsCard, githubError?: string | null }> {
  const data = await apiRequest<{ card: ProjectsCard, githubError?: string | null }>(profile, `/api/cards/${cardId}`, { method: 'PATCH', body: payload })
  if (data.card?.id !== cardId)
    throw new RequestError('Invalid card response.', 200)
  return data
}

export async function moveCard(profile: ProjectsProfile, cardId: number, columnId: number, revision: number, position = 0): Promise<{ card: ProjectsCard, githubError?: string | null }> {
  return apiRequest(profile, `/api/cards/${cardId}/move`, { method: 'POST', body: { column_id: columnId, position, revision } })
}

export async function pushCardToGitHub(profile: ProjectsProfile, cardId: number, repoFullName?: string, revision?: number): Promise<{ ok: boolean, action: string, card: ProjectsCard }> {
  return apiRequest(profile, `/api/cards/${cardId}/push-github`, {
    method: 'POST',
    body: { github_repo: repoFullName, revision },
  })
}

export async function bulkUpdateCards(profile: ProjectsProfile, payload: {
  card_ids: number[]
  column_id?: number
  priority?: string
  sprint_id?: number | null
  assignee_user_id?: number | null
  assignee_name?: string | null
  due_date?: string | null
  add_labels?: Array<{ name: string, color?: string }>
  remove_labels?: string[]
  archive?: boolean
  delete?: boolean
}): Promise<BulkResult> {
  const { card_ids, ...patch } = payload
  const unique = [...new Set(card_ids)]
  const changed = new Set<number>()
  const errors: string[] = []
  for (let offset = 0; offset < unique.length; offset += 100) {
    const ids = unique.slice(offset, offset + 100)
    try {
      const result = await apiRequest<BulkResult>(profile, '/api/cards/bulk', { method: 'POST', body: { ...patch, ids } })
      for (const id of result.changedIds)
        changed.add(id)
      errors.push(...result.errors)
    }
    catch (err) {
      errors.push(err instanceof Error ? err.message : 'Bulk update failed.')
      break
    }
  }
  const skippedIds = unique.filter(id => !changed.has(id))
  return { ok: !errors.length && !skippedIds.length, updated: changed.size, changedIds: [...changed], skippedIds, errors }
}

export async function deleteCard(profile: ProjectsProfile, cardId: number): Promise<{ ok: boolean }> {
  return apiRequest(profile, `/api/cards/${cardId}`, { method: 'DELETE' })
}

export async function archiveCard(profile: ProjectsProfile, cardId: number, archive = true): Promise<{ ok: boolean, card: ProjectsCard }> {
  if (!archive)
    return apiRequest(profile, `/api/cards/${cardId}/unarchive`, { method: 'POST' })
  return apiRequest(profile, `/api/cards/${cardId}/archive`, { method: 'POST', body: { archive: true } })
}

export async function fetchArchivedCards(profile: ProjectsProfile, boardId: number, signal?: AbortSignal): Promise<{ cards: ProjectsCard[] }> {
  const data = await apiRequest<{ cards?: ProjectsCard[] }>(profile, `/api/boards/${boardId}?archived=1&limit=200`, { signal })
  return { cards: Array.isArray(data.cards) ? data.cards.filter(c => c.is_archived) : [] }
}

export async function fetchInbox(profile: ProjectsProfile, limit = 60, signal?: AbortSignal, includeArchived = false): Promise<ProjectsInboxResponse> {
  return apiRequest(profile, `/api/inbox?limit=${limit}${includeArchived ? '&include_archived=1' : ''}`, { signal })
}

export async function updateInboxItemState(
  profile: ProjectsProfile,
  activityId: number,
  patch: { read?: boolean, archive?: boolean, snooze_until?: string | null },
): Promise<{ ok: boolean, activity_log_id: number, read_at?: string | null, archived_at?: string | null, snoozed_until?: string | null }> {
  return apiRequest(profile, `/api/inbox/${activityId}/state`, { method: 'POST', body: patch })
}

export async function markAllInboxReadServer(profile: ProjectsProfile, ids?: number[]): Promise<{ ok: boolean, marked: number }> {
  return apiRequest(profile, '/api/inbox/read-all', { method: 'POST', body: ids ? { ids } : {} })
}

export async function fetchMyIssues(profile: ProjectsProfile, tab: MyIssuesTab = 'assigned', signal?: AbortSignal): Promise<ProjectsMyIssuesResponse & { cards: ProjectsCard[] }> {
  const res = await apiRequest<ProjectsMyIssuesResponse>(profile, `/api/me/issues?tab=${encodeURIComponent(tab)}`, { signal })
  return { ...res, cards: res.cards ?? res.issues ?? [] }
}

export function subscribeWorkspaceStream(
  profile: ProjectsProfile,
  onEvent: (event: ProjectsStreamEvent) => void,
  onStatus?: (status: 'connecting' | 'connected' | 'disconnected') => void,
  signal?: AbortSignal,
): () => void {
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted)
      controller.abort()
    else
      signal.addEventListener('abort', onAbort, { once: true })
  }

  let retryMs = 1500
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let lastEventId = ''
  // A stream that ends after working is reopened without a word: only a failed attempt is worth showing.
  let reopening = false

  const connect = async (): Promise<void> => {
    if (controller.signal.aborted)
      return
    let opened = false
    const ended = () => {
      if (controller.signal.aborted)
        return
      reopening = opened
      if (!opened)
        onStatus?.('disconnected')
      scheduleReconnect()
    }
    if (!reopening)
      onStatus?.('connecting')
    const base = normalizeBaseUrl(profile.url)
    const registered = matchingProfile(profile)
    const source = registered ?? profile
    const params = new URLSearchParams()
    if (profile.activeTeamId)
      params.set('team', String(profile.activeTeamId))
    if (lastEventId)
      params.set('lastEventId', lastEventId)
    const queryStr = params.toString() ? `?${params.toString()}` : ''
    const buildHeaders = (token: string): Record<string, string> => ({
      'Accept': 'text/event-stream',
      'Authorization': `Bearer ${token}`,
      ...(profile.activeTeamId ? { 'X-ProjectsHQ-Team': String(profile.activeTeamId) } : {}),
      ...(lastEventId ? { 'Last-Event-ID': lastEventId } : {}),
    })
    try {
      let res = await fetch(`${base}/api/events/stream${queryStr}`, {
        method: 'GET',
        headers: buildHeaders(source.token),
        signal: controller.signal,
      })
      if (res.status === 401 && source.refreshToken && !controller.signal.aborted) {
        const refreshed = await refreshAccessToken(source, controller.signal)
        if (refreshed && !controller.signal.aborted) {
          res = await fetch(`${base}/api/events/stream${queryStr}`, {
            method: 'GET',
            headers: buildHeaders(refreshed.token),
            signal: controller.signal,
          })
        }
      }
      if (!res.ok || !res.body) {
        ended()
        return
      }
      retryMs = 1500
      opened = true
      if (!reopening)
        onStatus?.('connected')
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (!controller.signal.aborted) {
        const { done, value } = await reader.read()
        if (done)
          break
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
        let splitIdx = buffer.indexOf('\n\n')
        while (splitIdx !== -1) {
          const chunk = buffer.slice(0, splitIdx)
          buffer = buffer.slice(splitIdx + 2)
          const dataLines: string[] = []
          for (const line of chunk.split('\n')) {
            if (line.startsWith('id:')) {
              const idVal = line.slice(3).trim()
              if (idVal)
                lastEventId = idVal
            }
            else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trimStart())
            }
          }
          const dataPayload = dataLines.join('\n')
          if (dataPayload) {
            try {
              const parsed = JSON.parse(dataPayload) as ProjectsStreamEvent
              if (parsed && typeof parsed.type === 'string') {
                if (parsed.id != null)
                  lastEventId = String(parsed.id)
                onEvent(parsed)
              }
            }
            catch {}
          }
          splitIdx = buffer.indexOf('\n\n')
        }
      }
      ended()
    }
    catch {
      ended()
    }
  }

  const scheduleReconnect = (): void => {
    if (controller.signal.aborted)
      return
    retryTimer = setTimeout(() => {
      retryTimer = null
      void connect()
    }, retryMs)
    retryMs = Math.min(30_000, Math.round(retryMs * 1.8))
  }

  void connect()

  return () => {
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
    if (signal)
      signal.removeEventListener('abort', onAbort)
    controller.abort()
  }
}

export async function addChecklistItem(profile: ProjectsProfile, cardId: number, title: string): Promise<{ item: ProjectsChecklistItem }> {
  return apiRequest(profile, `/api/cards/${cardId}/checklists`, { method: 'POST', body: { title } })
}

export async function toggleChecklistItem(profile: ProjectsProfile, itemId: number, isCompleted: boolean): Promise<{ item: ProjectsChecklistItem }> {
  return apiRequest(profile, `/api/checklists/${itemId}`, { method: 'PATCH', body: { is_completed: isCompleted } })
}

export async function updateChecklistItemTitle(profile: ProjectsProfile, itemId: number, title: string): Promise<{ item: ProjectsChecklistItem }> {
  return apiRequest(profile, `/api/checklists/${itemId}`, { method: 'PATCH', body: { title } })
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

export async function updateCardComment(profile: ProjectsProfile, commentId: number, body: string): Promise<{ comment: ProjectsComment }> {
  return apiRequest(profile, `/api/comments/${commentId}`, { method: 'PATCH', body: { body } })
}

export async function deleteCardComment(profile: ProjectsProfile, commentId: number): Promise<{ ok: boolean }> {
  return apiRequest(profile, `/api/comments/${commentId}`, { method: 'DELETE' })
}

export async function toggleCommentReaction(profile: ProjectsProfile, commentId: number, emoji: string): Promise<{ ok: boolean, comment_id: number, reactions: ProjectsCommentReaction[] }> {
  return apiRequest(profile, `/api/comments/${commentId}/reactions`, { method: 'POST', body: { emoji } })
}

export async function addCardRelation(profile: ProjectsProfile, cardId: number, targetCardId: number, relationType: 'blocks' | 'blocked_by' | 'relates_to' | 'duplicate_of'): Promise<{ relations: ProjectsCardRelation[] }> {
  return apiRequest(profile, `/api/cards/${cardId}/relations`, { method: 'POST', body: { target_card_id: targetCardId, relation_type: relationType } })
}

export async function removeCardRelation(profile: ProjectsProfile, cardId: number, relationId: number): Promise<{ ok: boolean, relations: ProjectsCardRelation[] }> {
  return apiRequest(profile, `/api/cards/${cardId}/relations/${relationId}`, { method: 'DELETE' })
}

export async function retryGitHubComment(profile: ProjectsProfile, commentId: number): Promise<{ comment: ProjectsComment }> {
  return apiRequest(profile, `/api/comments/${commentId}/push-github`, { method: 'POST', body: {} })
}

export async function createSprint(profile: ProjectsProfile, boardId: number, payload: { name: string, goal?: string, start_date?: string | null, end_date?: string | null }): Promise<{ sprint: ProjectsSprint }> {
  return apiRequest(profile, `/api/boards/${boardId}/sprints`, { method: 'POST', body: payload })
}

export async function updateSprint(profile: ProjectsProfile, sprintId: number, payload: { name?: string, goal?: string | null, start_date?: string | null, end_date?: string | null }): Promise<{ sprint: ProjectsSprint }> {
  return apiRequest(profile, `/api/sprints/${sprintId}`, { method: 'PATCH', body: payload })
}

export async function deleteSprint(profile: ProjectsProfile, sprintId: number): Promise<{ ok: boolean }> {
  return apiRequest(profile, `/api/sprints/${sprintId}`, { method: 'DELETE' })
}

export async function fetchSprintBurndown(profile: ProjectsProfile, sprintId: number, signal?: AbortSignal): Promise<{ sprint_id: number, total_scope: number, points: Array<{ date: string, ideal: number, scope: number, completed: number | null }> }> {
  return apiRequest(profile, `/api/sprints/${sprintId}/burndown`, { signal })
}

export async function searchWorkspaceCards(
  profile: ProjectsProfile,
  query: string,
  limit = 15,
  facets?: SearchFacets,
  signal?: AbortSignal,
): Promise<{ results: ProjectsCard[] }> {
  const params = new URLSearchParams()
  if (query.trim())
    params.set('q', query.trim())
  params.set('limit', String(limit))
  if (facets?.priority) params.set('priority', facets.priority)
  if (facets?.board_id) params.set('board_id', String(facets.board_id))
  if (facets?.assignee_id) params.set('assignee_id', String(facets.assignee_id))
  if (facets?.label) params.set('label', facets.label)
  if (facets?.state_category) params.set('state_category', facets.state_category)
  if (facets?.has_pr) params.set('has_pr', '1')
  if (facets?.due_before) params.set('due_before', facets.due_before)
  if (facets?.due_after) params.set('due_after', facets.due_after)
  if (facets?.include_archived) params.set('include_archived', '1')
  return apiRequest(profile, `/api/search?${params.toString()}`, { signal })
}

export async function startSprint(profile: ProjectsProfile, sprintId: number): Promise<{ sprint: ProjectsSprint }> {
  return apiRequest(profile, `/api/sprints/${sprintId}/start`, { method: 'POST', body: {} })
}

export async function completeSprint(profile: ProjectsProfile, sprintId: number, rolloverSprintId?: number | null): Promise<{ sprint: ProjectsSprint, rollover_sprint_id?: number | null }> {
  return apiRequest(profile, `/api/sprints/${sprintId}/complete`, {
    method: 'POST',
    body: rolloverSprintId ? { rollover_sprint_id: rolloverSprintId } : {},
  })
}

export async function fetchBoardVelocity(profile: ProjectsProfile, boardId: number, signal?: AbortSignal): Promise<ProjectsCycleVelocity> {
  return apiRequest(profile, `/api/boards/${boardId}/sprints/velocity`, { signal })
}

export async function fetchSprintInsights(profile: ProjectsProfile, sprintId: number, signal?: AbortSignal): Promise<ProjectsCycleInsights> {
  return apiRequest(profile, `/api/sprints/${sprintId}/insights`, { signal })
}

export async function fetchTriage(profile: ProjectsProfile, signal?: AbortSignal): Promise<{ items: ProjectsCard[] }> {
  return apiRequest(profile, '/api/triage', { signal })
}

export async function triageCardAction(
  profile: ProjectsProfile,
  cardId: number,
  action: 'accept' | 'decline' | 'duplicate' | 'snooze',
  payload: Record<string, unknown> = {},
): Promise<{ ok: boolean, card: ProjectsCard }> {
  return apiRequest(profile, `/api/triage/${cardId}/${action}`, { method: 'POST', body: payload })
}

export async function fetchSavedViews(profile: ProjectsProfile, signal?: AbortSignal): Promise<{ views: ProjectsSavedView[] }> {
  return apiRequest(profile, '/api/views', { signal })
}

export async function createSavedView(profile: ProjectsProfile, payload: {
  name: string
  board_id?: number | null
  is_shared?: boolean
  icon?: string | null
  filters?: Record<string, unknown>
  display?: Record<string, unknown>
}): Promise<{ view: ProjectsSavedView }> {
  return apiRequest(profile, '/api/views', { method: 'POST', body: payload })
}

export async function updateSavedView(profile: ProjectsProfile, viewId: number, patch: {
  name?: string
  is_shared?: boolean
  icon?: string | null
  filters?: Record<string, unknown>
  display?: Record<string, unknown>
}): Promise<{ view: ProjectsSavedView }> {
  return apiRequest(profile, `/api/views/${viewId}`, { method: 'PATCH', body: patch })
}

export async function deleteSavedView(profile: ProjectsProfile, viewId: number): Promise<{ ok: boolean, id: number }> {
  return apiRequest(profile, `/api/views/${viewId}`, { method: 'DELETE' })
}

export async function updateMyProfile(profile: ProjectsProfile, payload: {
  name?: string
  github_login?: string | null
  avatar?: string | null
}): Promise<{ user: { id: number, name: string, email: string, avatar?: string | null, github_login?: string | null } }> {
  return apiRequest(profile, '/api/me/profile', { method: 'PATCH', body: payload })
}

export async function fetchWorkspaceWebhooks(profile: ProjectsProfile, signal?: AbortSignal): Promise<{ webhooks: ProjectsWorkspaceWebhook[] }> {
  return apiRequest(profile, '/api/webhooks', { signal })
}

export async function createWorkspaceWebhook(profile: ProjectsProfile, payload: {
  name: string
  url: string
  events?: string[]
  secret?: string
}): Promise<{ webhook: ProjectsWorkspaceWebhook }> {
  return apiRequest(profile, '/api/webhooks', { method: 'POST', body: payload })
}

export async function updateWorkspaceWebhook(profile: ProjectsProfile, webhookId: number, patch: {
  name?: string
  url?: string
  events?: string[]
  is_enabled?: boolean
  rotate_secret?: boolean
}): Promise<{ webhook: ProjectsWorkspaceWebhook }> {
  return apiRequest(profile, `/api/webhooks/${webhookId}`, { method: 'PATCH', body: patch })
}

export async function deleteWorkspaceWebhook(profile: ProjectsProfile, webhookId: number): Promise<{ ok: boolean, id: number }> {
  return apiRequest(profile, `/api/webhooks/${webhookId}`, { method: 'DELETE' })
}

export async function testWorkspaceWebhook(profile: ProjectsProfile, webhookId: number): Promise<{ ok: boolean, status: string }> {
  return apiRequest(profile, `/api/webhooks/${webhookId}/test`, { method: 'POST', body: {} })
}

export async function fetchGitHubWebhookDeliveries(profile: ProjectsProfile, signal?: AbortSignal): Promise<{ deliveries: ProjectsGitHubWebhookDelivery[] }> {
  return apiRequest(profile, '/api/github/webhooks/deliveries', { signal })
}

export async function exportBoardIssues(profile: ProjectsProfile, boardId: number, format: 'csv' | 'json' | 'md'): Promise<string> {
  const base = normalizeBaseUrl(profile.url)
  const source = matchingProfile(profile) ?? profile
  const res = await fetch(`${base}/api/boards/${boardId}/export?format=${format}`, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${source.token}`,
      ...(profile.activeTeamId ? { 'X-ProjectsHQ-Team': String(profile.activeTeamId) } : {}),
    },
  })
  if (!res.ok)
    throw new RequestError(`Export failed (${res.status}).`, res.status)
  return await res.text()
}

export async function importBoardIssues(
  profile: ProjectsProfile,
  boardId: number,
  payload: { csv?: string, issues?: Array<Record<string, unknown>> },
): Promise<{ ok: boolean, imported: number, cards: ProjectsCard[] }> {
  return apiRequest(profile, `/api/boards/${boardId}/import`, { method: 'POST', body: payload, timeoutMs: SYNC_REQUEST_TIMEOUT_MS })
}

export async function cloneCard(profile: ProjectsProfile, cardId: number, payload: { include_checklists?: boolean, title?: string } = {}): Promise<{ ok: boolean, card: ProjectsCard }> {
  return apiRequest(profile, `/api/cards/${cardId}/clone`, { method: 'POST', body: payload })
}

export async function syncSprintMilestone(profile: ProjectsProfile, sprintId: number): Promise<{ ok: boolean, sprint: ProjectsSprint, milestone: { number: number, title: string, state: string } }> {
  return apiRequest(profile, `/api/sprints/${sprintId}/sync-github`, { method: 'POST', body: {} })
}

export async function fetchWorkspaceLabels(profile: ProjectsProfile, signal?: AbortSignal): Promise<{ labels: ProjectsWorkspaceLabel[] }> {
  return apiRequest(profile, '/api/labels', { signal })
}

export async function createWorkspaceLabel(profile: ProjectsProfile, payload: { name: string, color?: string, description?: string | null }): Promise<{ label: ProjectsWorkspaceLabel }> {
  return apiRequest(profile, '/api/labels', { method: 'POST', body: payload })
}

export async function updateWorkspaceLabel(profile: ProjectsProfile, labelId: number, payload: { name?: string, color?: string, description?: string | null }): Promise<{ label: ProjectsWorkspaceLabel }> {
  return apiRequest(profile, `/api/labels/${labelId}`, { method: 'PATCH', body: payload })
}

export async function deleteWorkspaceLabel(profile: ProjectsProfile, labelId: number): Promise<{ ok: boolean, id: number }> {
  return apiRequest(profile, `/api/labels/${labelId}`, { method: 'DELETE' })
}

export interface ProjectsPersonalAccessToken {
  id: number
  name: string | null
  scopes: string | string[] | null
  expires_at: string | null
  created_at: string
  updated_at?: string | null
}

export interface ProjectsServerVersion {
  name: string
  version: string
  releaseSha: string | null
  environment: string
  minDesktopVersion: string
}

export interface ProjectsTeamInvitation {
  id: number
  team_id: number
  email: string
  role: 'admin' | 'member'
  status: 'pending' | 'accepted' | 'revoked'
  expires_at: string | null
  created_at: string
}

export interface ProjectsTransferCandidate {
  id: number
  name: string
  card_count: number
  eligible: boolean
}

export interface ProjectsTransferPreview {
  teamId: number
  teamName: string
  boards: ProjectsTransferCandidate[]
}

export interface ProjectsWorkspaceWebhookDelivery {
  id: number
  webhook_id: number
  event_type: string
  status: string
  http_status: number | null
  error: string | null
  delivered_at: string
}

export async function fetchServerVersion(profile: ProjectsProfile, signal?: AbortSignal): Promise<ProjectsServerVersion> {
  return apiRequest(profile, '/api/version', { signal })
}

export async function fetchMyTokens(profile: ProjectsProfile, signal?: AbortSignal): Promise<{ tokens: ProjectsPersonalAccessToken[] }> {
  return apiRequest(profile, '/api/me/tokens', { signal })
}

export async function createMyToken(
  profile: ProjectsProfile,
  payload: { name: string, scopes?: string[], expires_in_days?: number },
): Promise<{ token: { id: number, name: string, scopes: string[], expires_at: string | null, access_token: string, token_type: 'Bearer' } }> {
  return apiRequest(profile, '/api/me/tokens', { method: 'POST', body: payload })
}

export async function revokeMyToken(profile: ProjectsProfile, tokenId: number): Promise<{ ok: boolean, id: number }> {
  return apiRequest(profile, `/api/me/tokens/${tokenId}`, { method: 'DELETE' })
}

export async function fetchTeamInvitations(profile: ProjectsProfile, signal?: AbortSignal): Promise<{ invitations: ProjectsTeamInvitation[] }> {
  return apiRequest(profile, '/api/team/invitations', { signal })
}

export async function createTeamWorkspace(
  profile: ProjectsProfile,
  payload: { name: string, description?: string | null },
): Promise<{
  ok: boolean
  team: { id: number, name: string, description: string | null, role: string, current: boolean, memberCount: number }
  workspace: { id: number, name: string, slug: string, team_id: number | null }
}> {
  return apiRequest(profile, '/api/teams', { method: 'POST', body: payload })
}

export async function createTeamInvitation(
  profile: ProjectsProfile,
  payload: { email: string, role?: 'admin' | 'member' },
): Promise<{ invitation: ProjectsTeamInvitation, invite_token: string, invite_url: string }> {
  return apiRequest(profile, '/api/team/invitations', { method: 'POST', body: payload })
}

export async function revokeTeamInvitation(profile: ProjectsProfile, invitationId: number): Promise<{ ok: boolean, id: number }> {
  return apiRequest(profile, `/api/team/invitations/${invitationId}`, { method: 'DELETE' })
}

export async function updateTeamMemberRole(
  profile: ProjectsProfile,
  userId: number,
  role: 'owner' | 'admin' | 'member',
): Promise<{ ok: boolean, member: { id: number, team_id: number, user_id: number, role: string } }> {
  return apiRequest(profile, `/api/team/members/${userId}`, { method: 'PATCH', body: { role } })
}

export async function removeTeamMember(profile: ProjectsProfile, userId: number): Promise<{ ok: boolean, user_id: number }> {
  return apiRequest(profile, `/api/team/members/${userId}`, { method: 'DELETE' })
}

export async function previewWorkspaceTransfer(profile: ProjectsProfile, signal?: AbortSignal): Promise<ProjectsTransferPreview> {
  return apiRequest(profile, '/api/workspace/transfer', { signal })
}

export async function transferPersonalBoard(
  profile: ProjectsProfile,
  payload: { boardId: number, teamId: number, confirm: true },
): Promise<{ ok: boolean, boardId?: number, teamId?: number }> {
  return apiRequest(profile, '/api/workspace/transfer', { method: 'POST', body: payload })
}

export async function fetchWorkspaceWebhookDeliveries(
  profile: ProjectsProfile,
  webhookId: number,
  signal?: AbortSignal,
): Promise<{ deliveries: ProjectsWorkspaceWebhookDelivery[] }> {
  return apiRequest(profile, `/api/webhooks/${webhookId}/deliveries`, { signal })
}

export async function fetchBoardTemplates(profile: ProjectsProfile, boardId: number, signal?: AbortSignal): Promise<{ templates: ProjectsBoardTemplate[] }> {
  return apiRequest(profile, `/api/boards/${boardId}/templates`, { signal })
}

export async function createBoardTemplate(profile: ProjectsProfile, boardId: number, payload: {
  name: string
  title_prefix?: string | null
  description?: string
  default_priority?: string
  default_card_type?: string
  labels?: Array<{ name: string, color: string }>
  checklist?: string[]
}): Promise<{ template: ProjectsBoardTemplate }> {
  return apiRequest(profile, `/api/boards/${boardId}/templates`, { method: 'POST', body: payload })
}

export async function deleteBoardTemplate(profile: ProjectsProfile, templateId: number): Promise<{ ok: boolean, id: number }> {
  return apiRequest(profile, `/api/templates/${templateId}`, { method: 'DELETE' })
}

export async function fetchCardActivityPage(profile: ProjectsProfile, cardId: number, beforeId?: number | null, limit = 25, signal?: AbortSignal): Promise<{ activities: ProjectsActivity[], hasMore: boolean, nextBeforeId?: number | null }> {
  const query = `?limit=${limit}${beforeId ? `&before_id=${beforeId}` : ''}`
  const res = await apiRequest<{ activities?: ProjectsActivity[], nextBeforeId?: number | null, hasMore?: boolean }>(profile, `/api/cards/${cardId}/activities${query}`, { signal })
  return {
    activities: res.activities ?? [],
    nextBeforeId: res.nextBeforeId ?? null,
    hasMore: Boolean(res.nextBeforeId ?? res.hasMore),
  }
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

type SyncResult = { ok: boolean, result: RepoSync } | ({ ok: boolean } & SyncSummary)

export function formatSyncResult(response: SyncResult): string {
  const result = 'result' in response ? response.result : response
  const label = 'repo' in result ? result.repo : `${result.reposSynced} repositories`
  return [`${label}. ${result.created} created, ${result.updated} updated, ${result.skipped} skipped, ${result.failed} failed.`, ...result.errors].join(' ')
}

export async function syncGitHub(profile: ProjectsProfile, payload: {
  repo_id?: number
  enable_all?: boolean
  force?: boolean
} = {}): Promise<SyncResult> {
  return apiRequest(profile, '/api/github/sync', { method: 'POST', body: payload, timeoutMs: SYNC_REQUEST_TIMEOUT_MS })
}

export async function updateGitHubSettings(profile: ProjectsProfile, payload: {
  auto_sync_enabled?: boolean
  auto_push_enabled?: boolean
  sync_prs?: boolean
  sync_interval_minutes?: number
  watched_orgs?: string[]
  webhook_secret?: string | null
}): Promise<{ ok: boolean }> {
  return apiRequest(profile, '/api/github/settings', { method: 'PATCH', body: payload })
}

export async function disconnectGitHub(profile: ProjectsProfile): Promise<{ ok: boolean }> {
  return apiRequest(profile, '/api/github/disconnect', { method: 'DELETE' })
}
