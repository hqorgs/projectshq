import type { BoardSummary, CardIdentity, CardType, SprintHistory } from '../shared/contracts'
import { KeptAnswers } from '../shared/revalidate'

export type WorkspaceSection = 'inbox' | 'triage' | 'my-issues' | 'overview' | 'board' | 'list' | 'sprints' | 'roadmap' | 'team' | 'github'

export interface PhqSavedView {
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

export interface PhqTeamMemberWorkload {
  user_id: number
  name: string
  email: string
  avatar?: string | null
  role: string
  board: PhqBoard | null
  open_count: number
  in_progress_count: number
  urgent_count: number
  done_count: number
  cards: PhqCard[]
}

export interface PhqInboxItem extends PhqActivity {
  card_id?: number | null
  board_id?: number | null
  card_key?: string | null
  card_title?: string | null
  card_board_id?: number | null
  card_priority?: string | null
  board_name?: string | null
  board_color?: string | null
  reason?: 'mention' | 'assigned' | 'comment' | 'activity' | null
  unread?: boolean
  read_at?: string | null
  archived_at?: string | null
  snoozed_until?: string | null
}

export interface PhqCycleVelocity {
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

export interface PhqCycleInsights {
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

export interface PhqWorkspaceWebhook {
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

export interface PhqGithubWebhookDelivery {
  id: number
  delivery_id: string
  event_type: string
  repo_full_name?: string | null
  status: string
  error?: string | null
  received_at?: string | null
  processed_at?: string | null
}

export interface PhqMyIssuesCounts {
  assigned: number
  created: number
  activity: number
  completed: number
  unassigned: number
}

export interface PhqBurndownPoint {
  date: string
  ideal: number
  scope: number
  completed: number | null
}

export interface PhqBurndown {
  sprint_id: number
  total_scope: number
  measure?: 'points' | 'cards'
  points: PhqBurndownPoint[]
}

export interface PhqSearchResult extends PhqCard {
  board_name?: string | null
  board_key_prefix?: string | null
  column_name?: string | null
  column_slug?: string | null
  column_color?: string | null
}

export interface PhqUser {
  id: number
  name: string
  email: string
  avatar?: string | null
  github_login?: string | null
}

export interface PhqWorkspace {
  id: number
  name: string
  slug: string
  description: string | null
  accent_color: string
}

export type PhqBoard = BoardSummary

export interface PhqColumn {
  id: number
  board_id: number
  name: string
  slug: string
  color: string
  position: number
  wip_limit: number | null
  state_category?: 'triage' | 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled' | null
  github_state_mapping: 'open' | 'closed' | 'none'
  github_label_mapping: string | null
}

export interface PhqLabel {
  name: string
  color: string
}

export interface PhqWorkspaceLabel {
  id: number
  workspace_id: number
  name: string
  color: string
  description?: string | null
}

export interface PhqCard extends CardIdentity {
  revision: number
  github_assignee: string | null
  sprint_id: number | null
  description: string | null
  priority: 'urgent' | 'high' | 'medium' | 'low'
  card_type: CardType
  position: number
  story_points: number | null
  due_date: string | null
  assignee_name: string | null
  assignee_avatar: string | null
  labels: PhqLabel[]
  github_repo: string | null
  github_issue_number: number | null
  github_url: string | null
  github_state: string | null
  github_pr_number?: number | null
  github_pr_url?: string | null
  github_pr_state?: 'draft' | 'open' | 'merged' | 'closed' | null
  github_pr_review_state?: 'approved' | 'changes_requested' | 'commented' | null
  github_ci_status?: 'success' | 'failure' | 'pending' | null
  github_ci_url?: string | null
  github_branch?: string | null
  parent_card_id?: number | null
  completed_at?: string | null
  github_sync_status: 'local' | 'synced' | 'pending_push' | 'error'
  github_sync_error: string | null
  github_synced_at: string | null
  checklist_total: number
  checklist_done: number
  comment_count: number
  sub_issue_total?: number
  sub_issue_done?: number
  blocked_by_count?: number
  created_at: string
  updated_at: string | null
}

export interface PhqChecklistItem {
  id: number
  card_id: number
  title: string
  is_completed: boolean
  position: number
}

export interface PhqCommentReaction {
  emoji: string
  count: number
  reacted: boolean
}

export interface PhqCardRelation {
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

export interface PhqBoardTemplate {
  id: number
  board_id: number
  name: string
  title_prefix?: string | null
  description?: string | null
  default_priority: 'urgent' | 'high' | 'medium' | 'low'
  default_card_type: CardType
  labels: PhqLabel[]
  checklist: string[]
}

export interface PhqComment {
  user_id: number | null
  id: number
  card_id: number
  author_name: string
  author_avatar: string | null
  body: string
  posted_to_github: boolean
  github_url: string | null
  created_at: string
  reactions?: PhqCommentReaction[]
}

export interface PhqSprint extends SprintHistory {
  id: number
  board_id: number
  name: string
  goal: string | null
  status: 'planned' | 'active' | 'completed'
  start_date: string | null
  end_date: string | null
  github_milestone_number?: number | null
}

export interface PhqGithubRepo {
  id: number
  board_id: number | null
  full_name: string
  owner: string
  name: string
  description: string | null
  html_url: string | null
  is_private: number
  is_archived: number
  open_issues_count: number
  sync_enabled: number
  auto_create_board: number
  last_synced_at: string | null
}

export interface PhqGithubStatus {
  connected: boolean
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
  repos: PhqGithubRepo[]
}

export interface PhqActivity {
  id: number
  actor_name: string
  action: string
  summary: string
  created_at: string
}

export interface PhqWorkspacePayload {
  teams?: Array<{ id: number, name: string, role: string }>
  team: { id: number, name: string, role: string, members: Array<{ user_id: number, name: string, email: string }> } | null
  user: PhqUser
  workspace: PhqWorkspace
  boards: PhqBoard[]
  activities: PhqActivity[]
  stats: {
    totalCards: number
    doneCards: number
    openCards: number
    inProgressCards: number
    urgentOpen: number
    githubSyncedCards: number
    syncedReposCount: number
    totalReposCount: number
  }
  priorityBreakdown: Array<{ priority: string, count: number }>
  github: PhqGithubStatus
}

const keptAnswers = new KeptAnswers()

export async function apiJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers as Record<string, string> | undefined),
  }
  if (typeof document !== 'undefined' && url.startsWith('/api/') && init.method && init.method !== 'GET') {
    const csrf = document.cookie.match(/(?:^|;\s*)X-CSRF-Token=([^;]+)/)?.[1]
    if (csrf)
      headers['X-CSRF-Token'] = csrf
  }
  const reading = url.startsWith('/api/') && (!init.method || init.method === 'GET')
  const key = `${headers['X-ProjectsHQ-Team'] ?? ''} ${url}`
  const kept = reading ? keptAnswers.get(key) : undefined
  if (kept)
    headers['If-None-Match'] = kept.etag
  const res = await fetch(url, {
    credentials: 'same-origin',
    // Answers are kept in this page only, never in the browser's disk cache.
    ...(reading ? { cache: 'no-store' as const } : {}),
    ...init,
    headers,
  })
  if (res.status === 304 && kept)
    return kept.data as T
  if (res.status === 204 && init.method === 'DELETE')
    return undefined as T
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const err = new Error(String((data as any)?.error || (data as any)?.message || `Request failed (${res.status})`)) as Error & { status?: number }
    err.status = res.status
    throw err
  }
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error(`Invalid JSON response (${res.status})`)
  if (reading)
    keptAnswers.keep(key, res.headers.get('etag'), data)
  return data as T
}

export const PRESET_COLORS = [
  '#4a52d6',
  '#3b82f6',
  '#06b6d4',
  '#10b981',
  '#f59e0b',
  '#f97316',
  '#ef4444',
  '#ec4899',
  '#8b5cf6',
  '#64748b',
] as const

export function priorityColor(priority: string): string {
  if (priority === 'urgent')
    return '#e5484d'
  if (priority === 'high')
    return '#f97316'
  if (priority === 'medium')
    return '#8f95a5'
  return '#686d7b'
}

export function priorityLabel(priority: string): string {
  if (priority === 'urgent')
    return 'Urgent'
  if (priority === 'high')
    return 'High'
  if (priority === 'medium')
    return 'Medium'
  return 'Low'
}

export type WorkflowStatusKind = 'triage' | 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done' | 'canceled'

export function columnStatusKind(col: Pick<PhqColumn, 'name' | 'slug' | 'github_state_mapping' | 'state_category'> | null | undefined): WorkflowStatusKind {
  if (!col)
    return 'todo'
  const text = `${col.slug || ''} ${col.name || ''}`.toLowerCase()
  const cat = col.state_category
  if (cat === 'triage')
    return 'triage'
  if (cat === 'backlog')
    return 'backlog'
  if (cat === 'unstarted')
    return 'todo'
  if (cat === 'started')
    return /review|qa|test|verify/.test(text) ? 'in_review' : 'in_progress'
  if (cat === 'completed')
    return 'done'
  if (cat === 'canceled')
    return 'canceled'
  if (/cancel|wont|duplicate|drop|archive/.test(text))
    return 'canceled'
  if (col.github_state_mapping === 'closed' || /\b(done|complete|closed|shipped|resolved)\b/.test(text))
    return 'done'
  if (/review|qa|test|verify/.test(text))
    return 'in_review'
  if (/progress|doing|active|working|dev|build/.test(text))
    return 'in_progress'
  if (/triage|inbox/.test(text))
    return 'triage'
  if (/backlog|icebox|later/.test(text))
    return 'backlog'
  return 'todo'
}

export function statusIconSvg(col: Pick<PhqColumn, 'name' | 'slug' | 'github_state_mapping' | 'state_category'> | null | undefined): string {
  const kind = columnStatusKind(col)
  if (kind === 'triage') {
    return '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="5.5" stroke="#f97316" stroke-width="1.35" stroke-dasharray="2.1 2.1"/><circle cx="7" cy="7" r="1.8" fill="#f97316"/></svg>'
  }
  if (kind === 'done') {
    return '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="6" fill="#4a52d6"/><path d="M4.5 7.2L6.2 8.9L9.6 5.3" stroke="#ffffff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  }
  if (kind === 'canceled') {
    return '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="5.5" stroke="#878b99" stroke-width="1.3"/><path d="M5 5L9 9M9 5L5 9" stroke="#878b99" stroke-width="1.3" stroke-linecap="round"/></svg>'
  }
  if (kind === 'in_review') {
    return '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="5.5" stroke="#10b981" stroke-width="1.4"/><path d="M7 3.2A3.8 3.8 0 1 1 3.2 7H7V3.2Z" fill="#10b981"/></svg>'
  }
  if (kind === 'in_progress') {
    return '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="5.5" stroke="#f59e0b" stroke-width="1.4"/><path d="M7 3.2A3.8 3.8 0 0 1 7 10.8V3.2Z" fill="#f59e0b"/></svg>'
  }
  if (kind === 'backlog') {
    return '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="5.5" stroke="#878b99" stroke-width="1.4" stroke-dasharray="2.1 2.1"/></svg>'
  }
  return '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="5.5" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.4"/></svg>'
}

export function priorityIconSvg(priority: string): string {
  if (priority === 'urgent') {
    return '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><rect x="1.5" y="1.5" width="11" height="11" rx="2.5" fill="#e5484d"/><path d="M7 4.2V7.6" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round"/><circle cx="7" cy="9.9" r="0.9" fill="#ffffff"/></svg>'
  }
  const active = priority === 'high' ? 3 : priority === 'medium' ? 2 : priority === 'low' ? 1 : 0
  if (active === 0) {
    return '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><rect x="2" y="6.25" width="2.4" height="1.5" rx="0.75" fill="currentColor" fill-opacity="0.35"/><rect x="5.8" y="6.25" width="2.4" height="1.5" rx="0.75" fill="currentColor" fill-opacity="0.35"/><rect x="9.6" y="6.25" width="2.4" height="1.5" rx="0.75" fill="currentColor" fill-opacity="0.35"/></svg>'
  }
  const barColor = priority === 'high' ? '#f97316' : 'currentColor'
  const b1 = active >= 1 ? (priority === 'high' ? '1' : '0.78') : '0.2'
  const b2 = active >= 2 ? (priority === 'high' ? '1' : '0.78') : '0.2'
  const b3 = active >= 3 ? (priority === 'high' ? '1' : '0.78') : '0.2'
  return `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><rect x="2" y="8" width="2.3" height="4" rx="0.8" fill="${barColor}" fill-opacity="${b1}"/><rect x="5.85" y="5.5" width="2.3" height="6.5" rx="0.8" fill="${barColor}" fill-opacity="${b2}"/><rect x="9.7" y="3" width="2.3" height="9" rx="0.8" fill="${barColor}" fill-opacity="${b3}"/></svg>`
}

const initialsCache = new Map<string, string>()

export function userInitials(name: string | null | undefined): string {
  const raw = String(name || '').trim()
  if (!raw)
    return '?'
  const hit = initialsCache.get(raw)
  if (hit !== undefined)
    return hit
  const parts = raw.split(/\s+/).filter(Boolean)
  const first = parts[0]
  const res = !first
    ? '?'
    : parts.length === 1
      ? first.slice(0, 2).toUpperCase()
      : `${first[0] || ''}${(parts[parts.length - 1] || '')[0] || ''}`.toUpperCase()
  if (initialsCache.size > 512)
    initialsCache.clear()
  initialsCache.set(raw, res)
  return res
}

const AVATAR_SWATCHES = ['#4a52d6', '#3b82f6', '#0ea5e9', '#10b981', '#d97706', '#e11d48', '#8b5cf6', '#64748b'] as const
const avatarColorCache = new Map<string, string>()

export function avatarColor(name: string | null | undefined): string {
  const input = String(name || '')
  const hit = avatarColorCache.get(input)
  if (hit !== undefined)
    return hit
  let hash = 0
  for (let i = 0; i < input.length; i++)
    hash = ((hash << 5) - hash + input.charCodeAt(i)) | 0
  const color = AVATAR_SWATCHES[Math.abs(hash) % AVATAR_SWATCHES.length] ?? '#4a52d6'
  if (avatarColorCache.size > 512)
    avatarColorCache.clear()
  avatarColorCache.set(input, color)
  return color
}

const shortDateCache = new Map<string, string>()
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso)
    return ''
  const day = iso.slice(0, 10)
  const hit = shortDateCache.get(day)
  if (hit !== undefined)
    return hit
  const date = new Date(`${day}T00:00:00Z`)
  const formatted = Number.isNaN(date.getTime()) ? day : `${SHORT_MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`
  if (shortDateCache.size > 512)
    shortDateCache.clear()
  shortDateCache.set(day, formatted)
  return formatted
}

/** A span of hours as "5h" or "2.5d"; "None yet" before there is anything to average. */
export function formatHours(hours: number | null | undefined): string {
  if (hours == null)
    return 'None yet'
  return hours >= 24 ? `${Math.round(hours / 24 * 10) / 10}d` : `${Math.round(hours)}h`
}

export function cardBranchName(card: Pick<PhqCard, 'card_key' | 'title'>): string {
  const key = String(card.card_key || 'issue').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const slug = String(card.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 42).replace(/-$/, '')
  return slug ? `${key}-${slug}` : key
}

export function cardTypeIcon(type: string): string {
  if (type === 'bug')
    return 'i-hugeicons-bug-01'
  if (type === 'feature')
    return 'i-hugeicons-sparkles'
  if (type === 'epic')
    return 'i-hugeicons-layers-01'
  if (type === 'issue')
    return 'i-hugeicons-github'
  return 'i-hugeicons-checkmark-circle-02'
}

export function formatRelativeDate(iso: string | null | undefined): string {
  if (!iso)
    return 'never'
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  if (diffSec < 15)
    return 'just now'
  if (diffSec < 60)
    return `${diffSec}s ago`
  if (diffSec < 3600)
    return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400)
    return `${Math.floor(diffSec / 3600)}h ago`
  return `${Math.floor(diffSec / 86400)}d ago`
}

let dueBadgeCacheDay = ''
const dueBadgeCache = new Map<string, { label: string, tone: string }>()

export function dueDateBadge(dueDate: string | null | undefined, now?: Date): { label: string, tone: string } | null {
  if (!dueDate)
    return null
  const dayStr = dueDate.slice(0, 10)
  if (!now) {
    const d = new Date()
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
    if (key !== dueBadgeCacheDay) {
      dueBadgeCacheDay = key
      dueBadgeCache.clear()
    }
    const hit = dueBadgeCache.get(dayStr)
    if (hit !== undefined)
      return hit
    const today = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
    const diffDays = Math.round((new Date(`${dayStr}T00:00:00Z`).getTime() - today) / 86400_000)
    const badge = diffDays < 0
      ? { label: `${Math.abs(diffDays)}d overdue`, tone: '#e11d48' }
      : diffDays === 0
        ? { label: 'Due today', tone: '#f59e0b' }
        : diffDays <= 3
          ? { label: `In ${diffDays}d`, tone: '#f59e0b' }
          : { label: dayStr.slice(5, 10), tone: '#64748b' }
    if (dueBadgeCache.size > 512)
      dueBadgeCache.clear()
    dueBadgeCache.set(dayStr, badge)
    return badge
  }
  // Compare calendar days in the viewer's timezone, without DST-hour drift.
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const diffDays = Math.round((new Date(`${dayStr}T00:00:00Z`).getTime() - today) / 86400_000)
  if (diffDays < 0)
    return { label: `${Math.abs(diffDays)}d overdue`, tone: '#e11d48' }
  if (diffDays === 0)
    return { label: 'Due today', tone: '#f59e0b' }
  if (diffDays <= 3)
    return { label: `In ${diffDays}d`, tone: '#f59e0b' }
  return { label: formatShortDate(dueDate), tone: 'var(--text-3)' }
}

export function readInputVal(event: Event): string {
  const t = event.target
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement)
    return t.value
  return ''
}

export function readCheckboxVal(event: Event): boolean {
  const t = event.target
  return t instanceof HTMLInputElement ? t.checked : false
}
