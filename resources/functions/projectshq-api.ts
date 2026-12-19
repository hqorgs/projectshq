import type { BoardSummary, CardIdentity, CardType, SprintHistory } from '../shared/contracts'

export type WorkspaceSection = 'overview' | 'board' | 'list' | 'sprints' | 'roadmap' | 'github'

export interface PhqUser {
  id: number
  name: string
  email: string
  avatar?: string | null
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
  github_state_mapping: 'open' | 'closed' | 'none'
  github_label_mapping: string | null
}

export interface PhqLabel {
  name: string
  color: string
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
  github_sync_status: 'local' | 'synced' | 'pending_push' | 'error'
  github_sync_error: string | null
  github_synced_at: string | null
  checklist_total: number
  checklist_done: number
  comment_count: number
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
}

export interface PhqSprint extends SprintHistory {
  id: number
  board_id: number
  name: string
  goal: string | null
  status: 'planned' | 'active' | 'completed'
  start_date: string | null
  end_date: string | null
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
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers,
  })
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
  return data as T
}

export function priorityColor(priority: string): string {
  if (priority === 'urgent')
    return '#e11d48'
  if (priority === 'high')
    return '#f97316'
  if (priority === 'medium')
    return '#826897'
  return '#64748b'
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
  if (diffSec < 60)
    return `${diffSec}s ago`
  if (diffSec < 3600)
    return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400)
    return `${Math.floor(diffSec / 3600)}h ago`
  return `${Math.floor(diffSec / 86400)}d ago`
}

export function dueDateBadge(dueDate: string | null | undefined, now = new Date()): { label: string, tone: string } | null {
  if (!dueDate)
    return null
  // Compare calendar days in the viewer's timezone, without DST-hour drift.
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const diffDays = Math.round((new Date(`${dueDate.slice(0, 10)}T00:00:00Z`).getTime() - today) / 86400_000)
  if (diffDays < 0)
    return { label: `${Math.abs(diffDays)}d overdue`, tone: '#e11d48' }
  if (diffDays === 0)
    return { label: 'Due today', tone: '#f59e0b' }
  if (diffDays <= 3)
    return { label: `In ${diffDays}d`, tone: '#f59e0b' }
  return { label: dueDate.slice(5, 10), tone: '#64748b' }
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
