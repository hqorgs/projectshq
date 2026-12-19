// JSON exchanged by the API, web dashboard and native applications.
export const cardTypes = ['task', 'bug', 'feature', 'epic', 'issue'] as const
export type CardType = typeof cardTypes[number]

export interface BoardSummary {
  id: number
  workspace_id: number
  name: string
  slug: string
  key_prefix: string
  color?: string | null
  icon?: string | null
  description?: string | null
  default_view?: string | null
  member_user_id?: number | null
  github_repo_full_name?: string | null
  card_count?: number
  open_count?: number
}

export interface CardIdentity {
  id: number
  board_id: number
  column_id: number
  card_key: string
  title: string
  revision?: number
  assignee_user_id?: number | null
  github_url?: string | null
}

export interface SprintHistory {
  committed_cards?: number | null
  delivered_cards?: number | null
  carried_cards?: number | null
  committed_points?: number | null
  delivered_points?: number | null
  carried_points?: number | null
}

export interface BulkResult {
  ok: boolean
  updated: number
  changedIds: number[]
  skippedIds: number[]
  errors: string[]
}

export interface SyncMetrics {
  checked: number
  changed: number
  skipped: number
  failed: number
  errors: string[]
}

export interface RepoSync extends SyncMetrics {
  repo: string
  notModified: boolean
  created: number
  updated: number
  commentsSynced: number
  boardId: number
}

export interface SyncSummary extends SyncMetrics {
  reposSynced: number
  created: number
  updated: number
  commentsSynced: number
  errors: string[]
  results: RepoSync[]
}

export interface Deployment {
  environment: string
  status: string
  preview_url: string | null
  synced_at: string
  commit_sha: string
}
