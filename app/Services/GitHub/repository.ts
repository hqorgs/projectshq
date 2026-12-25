import { claimRowLease, db, type RowLease } from '@stacksjs/database/runtime'

export interface GithubConnectionRow {
  id: number
  user_id: number
  workspace_id: number
  github_user_id: string | null
  account_login: string
  account_avatar: string | null
  access_token: string
  token_scopes: string | null
  watched_orgs_json: string
  auto_sync_enabled: number
  auto_push_enabled: number
  sync_interval_minutes: number
  sync_prs: number
  webhook_secret: string | null
  last_synced_at: string | null
  last_sync_status: string | null
  last_sync_summary: string | null
}

export interface GithubRepoRow {
  id: number
  connection_id: number
  board_id: number | null
  github_repo_id: string
  full_name: string
  owner: string
  name: string
  description: string | null
  html_url: string | null
  is_private: number
  is_archived: number
  default_branch: string
  open_issues_count: number
  sync_enabled: number
  auto_create_board: number
  comments_pending: number
  issues_since: string | null
  comments_since: string | null
  etag: string | null
  last_synced_at: string | null
}

export async function rows<T>(sql: string, values: (string | number | null)[] = []): Promise<T[]> {
  return await db.unsafe(sql, values) as unknown as T[]
}

export async function getWorkspaceConnection(workspaceId: number): Promise<GithubConnectionRow | null> {
  return (await rows<GithubConnectionRow>('SELECT * FROM github_connections WHERE workspace_id = ?', [workspaceId]))[0] ?? null
}

export async function connection(id: number): Promise<GithubConnectionRow> {
  const [conn] = await rows<GithubConnectionRow>('SELECT * FROM github_connections WHERE id = ?', [id])
  if (!conn)
    throw new Error('GitHub connection not found')
  return conn
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function concurrently<T>(items: T[], workers: number, work: (item: T) => Promise<void>): Promise<void> {
  const queue = items.values()
  await Promise.all(Array.from({ length: Math.min(items.length, workers) }, async () => {
    for (const item of queue)
      await work(item)
  }))
}

export interface RepositoryJob {
  conn: GithubConnectionRow
  repo: GithubRepoRow
  lease: RowLease
}

// All writes after network I/O run in lease.commit, which checks ownership in
// the same transaction. An expired process cannot write after a takeover.
export async function withRepository<T>(
  connectionId: number,
  repoId: number,
  work: (job: RepositoryJob) => Promise<T>,
): Promise<T> {
  const scope = { id: repoId, connection_id: connectionId }
  const deadline = Date.now() + 30_000
  for (;;) {
    const lease = await claimRowLease('github_repos', scope, { token: 'sync_lock', heartbeat: 'sync_lock_at' }, 90_000)
    if (!lease) {
      if (!(await rows('SELECT id FROM github_repos WHERE id = ? AND connection_id = ?', [repoId, connectionId])).length)
        throw new Error('GitHub repository not found')
      if (Date.now() >= deadline)
        throw new Error('Repository is still syncing. Please retry shortly.')
      await Bun.sleep(100)
      continue
    }

    const timer = setInterval(() => {
      lease.renew().catch(() => false)
    }, 25_000)
    try {
      const [repo] = await rows<GithubRepoRow>('SELECT * FROM github_repos WHERE id = ? AND connection_id = ?', [repoId, connectionId])
      if (!repo || repo.is_archived)
        throw new Error('GitHub repository unavailable or archived')
      const conn = await connection(connectionId)
      return await work({ conn, repo, lease })
    }
    finally {
      clearInterval(timer)
      await lease.release()
    }
  }
}
