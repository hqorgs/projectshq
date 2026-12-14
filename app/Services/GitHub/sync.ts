import { db } from '@stacksjs/database'
import {
  type BoardRow,
  type ColumnRow,
  createDefaultColumns,
  deriveKeyPrefix,
  recordActivity,
  slugify,
} from '../../Support/access'
import { decryptSecret, encryptSecret } from '../../Support/crypto'
import {
  createGitHubComment,
  createGitHubIssue,
  type FetchLike,
  getAuthenticatedUser,
  type GitHubIssue,
  listAccessibleRepos,
  listIssueComments,
  listOrgRepos,
  listRepoIssues,
  listUserOrgs,
  updateGitHubIssue,
} from './client'

export interface GithubConnectionRow {
  id: number
  user_id: number
  workspace_id: number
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
  etag: string | null
  last_synced_at: string | null
}

export interface CardLabel {
  name: string
  color: string
}

export interface SyncRepoResult {
  repo: string
  notModified: boolean
  created: number
  updated: number
  commentsSynced: number
  boardId: number
}

function normalizeLabels(raw: GitHubIssue['labels']): CardLabel[] {
  if (!Array.isArray(raw))
    return []
  return raw
    .map((item) => {
      if (typeof item === 'string')
        return { name: item, color: '#64748b' }
      const name = String(item?.name || '').trim()
      if (!name)
        return null
      const color = item?.color ? (item.color.startsWith('#') ? item.color : `#${item.color}`) : '#64748b'
      return { name, color }
    })
    .filter((v): v is CardLabel => v !== null)
}

export function inferPriorityFromLabels(labels: CardLabel[]): 'urgent' | 'high' | 'medium' | 'low' {
  const names = labels.map(l => l.name.toLowerCase())
  if (names.some(n => n.includes('urgent') || n.includes('critical') || n === 'p0' || n === 'sev0' || n === 'blocker'))
    return 'urgent'
  if (names.some(n => n.includes('high') || n === 'p1' || n === 'sev1' || n === 'important'))
    return 'high'
  if (names.some(n => n.includes('low') || n === 'p3' || n === 'minor' || n === 'good first issue'))
    return 'low'
  return 'medium'
}

export function inferCardTypeFromLabels(labels: CardLabel[]): 'bug' | 'feature' | 'epic' | 'issue' | 'task' {
  const names = labels.map(l => l.name.toLowerCase())
  if (names.some(n => n === 'bug' || n.includes('bug') || n.includes('defect')))
    return 'bug'
  if (names.some(n => n === 'epic' || n.includes('epic')))
    return 'epic'
  if (names.some(n => n === 'enhancement' || n === 'feature' || n.includes('feature')))
    return 'feature'
  return 'issue'
}

export function pickColumnForIssue(columns: ColumnRow[], state: string, labels: CardLabel[]): ColumnRow {
  const labelSet = new Set(labels.map(l => l.name.toLowerCase()))
  if (state === 'closed') {
    const closedCol = columns.find(c => c.github_state_mapping === 'closed')
    if (closedCol)
      return closedCol
  }

  for (const col of columns) {
    if (col.github_label_mapping && labelSet.has(col.github_label_mapping.toLowerCase()))
      return col
  }

  // Default open column: prefer "To Do" (open + no label mapping), then first open column, then first column
  const defaultOpen = columns.find(c => c.github_state_mapping === 'open' && !c.github_label_mapping)
    ?? columns.find(c => c.github_state_mapping === 'open')
    ?? columns[0]
  if (!defaultOpen)
    throw new Error('Board has no columns configured for GitHub sync')
  return defaultOpen
}

export async function getWorkspaceConnection(workspaceId: number): Promise<GithubConnectionRow | null> {
  const rows = (await db.unsafe(
    'SELECT * FROM github_connections WHERE workspace_id = ? ORDER BY id DESC LIMIT 1',
    [workspaceId],
  )) as unknown as GithubConnectionRow[]
  return rows?.[0] ?? null
}

/** Connect (or update) a GitHub account for a workspace and immediately discover accessible repos. */
export async function connectGitHubAccount(input: {
  workspaceId: number
  userId: number
  actorName: string
  accessToken: string
  watchedOrgs?: string[]
  autoSyncEnabled?: boolean
  autoPushEnabled?: boolean
  syncPrs?: boolean
  webhookSecret?: string | null
  fetcher?: FetchLike
}): Promise<{ connection: GithubConnectionRow, orgs: string[], repos: GithubRepoRow[] }> {
  const { user, scopes } = await getAuthenticatedUser(input.accessToken, input.fetcher)
  const orgList = await listUserOrgs(input.accessToken, input.fetcher).catch(() => [])
  const orgLogins = orgList.map(o => o.login)
  const now = new Date().toISOString()
  const encryptedToken = encryptSecret(input.accessToken)
  const encryptedWebhook = input.webhookSecret ? encryptSecret(input.webhookSecret) : null
  const watchedJson = JSON.stringify(input.watchedOrgs ?? [])

  const existing = await getWorkspaceConnection(input.workspaceId)
  let connectionId: number
  if (existing) {
    await db.unsafe(
      `UPDATE github_connections
          SET user_id = ?, account_login = ?, account_avatar = ?, access_token = ?, token_scopes = ?,
              watched_orgs_json = ?, auto_sync_enabled = ?, auto_push_enabled = ?, sync_prs = ?,
              webhook_secret = COALESCE(?, webhook_secret), updated_at = ?
        WHERE id = ?`,
      [
        input.userId,
        user.login,
        user.avatar_url || null,
        encryptedToken,
        scopes,
        watchedJson,
        input.autoSyncEnabled === false ? 0 : 1,
        input.autoPushEnabled === false ? 0 : 1,
        input.syncPrs === true ? 1 : 0,
        encryptedWebhook,
        now,
        existing.id,
      ],
    )
    connectionId = existing.id
  }
  else {
    await db.unsafe(
      `INSERT INTO github_connections (
         user_id, workspace_id, account_login, account_avatar, access_token, token_scopes,
         watched_orgs_json, auto_sync_enabled, auto_push_enabled, sync_interval_minutes,
         sync_prs, webhook_secret, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 5, ?, ?, ?, ?)`,
      [
        input.userId,
        input.workspaceId,
        user.login,
        user.avatar_url || null,
        encryptedToken,
        scopes,
        watchedJson,
        input.autoSyncEnabled === false ? 0 : 1,
        input.autoPushEnabled === false ? 0 : 1,
        input.syncPrs === true ? 1 : 0,
        encryptedWebhook,
        now,
        now,
      ],
    )
    const inserted = await getWorkspaceConnection(input.workspaceId)
    connectionId = inserted!.id
  }

  const repos = await discoverRepositories(connectionId, { fetcher: input.fetcher })
  const connection = (await getWorkspaceConnection(input.workspaceId))!

  await recordActivity({
    workspaceId: input.workspaceId,
    actorName: input.actorName,
    action: 'github.connected',
    summary: `Connected GitHub account @${user.login} and discovered ${repos.length} repositories.`,
  })

  return { connection, orgs: orgLogins, repos }
}

/** Discover all accessible repositories for a GitHub connection and upsert into local SQLite. */
export async function discoverRepositories(
  connectionId: number,
  options: { fetcher?: FetchLike, autoEnableWithIssues?: boolean } = {},
): Promise<GithubRepoRow[]> {
  const connRows = (await db.unsafe('SELECT * FROM github_connections WHERE id = ? LIMIT 1', [connectionId])) as unknown as GithubConnectionRow[]
  const conn = connRows?.[0]
  if (!conn)
    throw new Error('GitHub connection not found')

  const token = decryptSecret(conn.access_token)
  const watchedOrgs: string[] = (() => {
    try {
      const parsed = JSON.parse(conn.watched_orgs_json || '[]')
      return Array.isArray(parsed) ? parsed.map(v => String(v).toLowerCase()) : []
    }
    catch {
      return []
    }
  })()

  const repoMap = new Map<string, Awaited<ReturnType<typeof listAccessibleRepos>>[number]>()
  if (watchedOrgs.length > 0) {
    for (const org of watchedOrgs) {
      const orgRepos = await listOrgRepos(token, org, { maxPages: 6, fetcher: options.fetcher }).catch(() => [])
      for (const r of orgRepos)
        repoMap.set(r.full_name.toLowerCase(), r)
    }
  }
  if (repoMap.size === 0) {
    const accessible = await listAccessibleRepos(token, { maxPages: 6, fetcher: options.fetcher })
    for (const r of accessible) {
      if (watchedOrgs.length === 0 || watchedOrgs.includes(r.owner.login.toLowerCase()))
        repoMap.set(r.full_name.toLowerCase(), r)
    }
  }
  const remoteRepos = [...repoMap.values()]
  const now = new Date().toISOString()

  for (const repo of remoteRepos) {

    const existingRows = (await db.unsafe(
      'SELECT * FROM github_repos WHERE connection_id = ? AND full_name = ? LIMIT 1',
      [connectionId, repo.full_name],
    )) as unknown as GithubRepoRow[]

    const existingRepo = existingRows?.[0]
    if (existingRepo) {
      await db.unsafe(
        `UPDATE github_repos
            SET description = ?, html_url = ?, is_private = ?, is_archived = ?, default_branch = ?,
                open_issues_count = ?, updated_at = ?
          WHERE id = ?`,
        [
          repo.description ?? null,
          repo.html_url,
          repo.private ? 1 : 0,
          repo.archived ? 1 : 0,
          repo.default_branch || 'main',
          Number(repo.open_issues_count || 0),
          now,
          existingRepo.id,
        ],
      )
    }
    else {
      const enableByDefault = options.autoEnableWithIssues === true && !repo.archived && Number(repo.open_issues_count || 0) > 0
      await db.unsafe(
        `INSERT INTO github_repos (
           connection_id, board_id, github_repo_id, full_name, owner, name, description, html_url,
           is_private, is_archived, default_branch, open_issues_count, sync_enabled, auto_create_board,
           created_at, updated_at
         ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [
          connectionId,
          String(repo.id),
          repo.full_name,
          repo.owner.login,
          repo.name,
          repo.description ?? null,
          repo.html_url,
          repo.private ? 1 : 0,
          repo.archived ? 1 : 0,
          repo.default_branch || 'main',
          Number(repo.open_issues_count || 0),
          enableByDefault ? 1 : 0,
          now,
          now,
        ],
      )
    }
  }

  return ((await db.unsafe(
    'SELECT * FROM github_repos WHERE connection_id = ? ORDER BY sync_enabled DESC, open_issues_count DESC, full_name ASC',
    [connectionId],
  )) as unknown as GithubRepoRow[]) ?? []
}

/** Ensure a target board exists for a synced GitHub repository (either dedicated or unified GitHub Issues board). */
export async function ensureBoardForRepo(workspaceId: number, repo: GithubRepoRow): Promise<{ board: BoardRow, columns: ColumnRow[] }> {
  if (repo.board_id) {
    const found = (await db.unsafe('SELECT * FROM boards WHERE id = ? AND workspace_id = ? LIMIT 1', [repo.board_id, workspaceId])) as unknown as BoardRow[]
    if (found?.[0]) {
      const columns = ((await db.unsafe('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [found[0].id])) as unknown as ColumnRow[]) ?? []
      return { board: found[0], columns: columns.length ? columns : await createDefaultColumns(found[0].id) }
    }
  }

  const now = new Date().toISOString()
  let board: BoardRow | undefined

  if (repo.auto_create_board) {
    const slug = slugify(repo.full_name.replace('/', '-'))
    const existing = (await db.unsafe('SELECT * FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1', [workspaceId, slug])) as unknown as BoardRow[]
    board = existing?.[0]
    if (!board) {
      const prefix = deriveKeyPrefix(repo.name)
      const countRow = ((await db.unsafe('SELECT COUNT(*) AS n FROM boards WHERE workspace_id = ?', [workspaceId])) as unknown as Array<{ n: number }>)[0]
      await db.unsafe(
        `INSERT INTO boards (workspace_id, name, slug, key_prefix, description, icon, color, default_view, github_repo_full_name, next_card_number, is_archived, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'board', ?, 1, 0, ?, ?, ?)`,
        [
          workspaceId,
          repo.name,
          slug,
          prefix,
          repo.description || `Synced issues from ${repo.full_name}`,
          'i-hugeicons-git-branch',
          '#2563eb',
          repo.full_name,
          Number(countRow?.n ?? 0),
          now,
          now,
        ],
      )
      board = ((await db.unsafe('SELECT * FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1', [workspaceId, slug])) as unknown as BoardRow[])[0]
      if (!board)
        throw new Error(`Failed to create dedicated board for ${repo.full_name}`)
      await createDefaultColumns(board.id)
    }
  }
  else {
    // Unified "GitHub Issues" board collecting synced issues across repositories
    const existing = (await db.unsafe('SELECT * FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1', [workspaceId, 'github-issues'])) as unknown as BoardRow[]
    board = existing?.[0]
    if (!board) {
      const countRow = ((await db.unsafe('SELECT COUNT(*) AS n FROM boards WHERE workspace_id = ?', [workspaceId])) as unknown as Array<{ n: number }>)[0]
      await db.unsafe(
        `INSERT INTO boards (workspace_id, name, slug, key_prefix, description, icon, color, default_view, github_repo_full_name, next_card_number, is_archived, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'board', NULL, 1, 0, ?, ?, ?)`,
        [
          workspaceId,
          'GitHub Issues',
          'github-issues',
          'GH',
          'All automatically synced GitHub repository issues in one unified board.',
          'i-hugeicons-github',
          '#0d9488',
          Number(countRow?.n ?? 0),
          now,
          now,
        ],
      )
      board = ((await db.unsafe('SELECT * FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1', [workspaceId, 'github-issues'])) as unknown as BoardRow[])[0]
      if (!board)
        throw new Error('Failed to create unified GitHub Issues board')
      await createDefaultColumns(board.id)
    }
  }

  if (!board)
    throw new Error('Could not resolve board for GitHub repository')
  await db.unsafe('UPDATE github_repos SET board_id = ?, updated_at = ? WHERE id = ?', [board.id, now, repo.id])
  const columns = ((await db.unsafe('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC', [board.id])) as unknown as ColumnRow[]) ?? []
  return { board, columns: columns.length ? columns : await createDefaultColumns(board.id) }
}

/** Pull issues (and comments) from a single GitHub repo into its mapped ProjectsHQ board. */
export async function syncSingleRepo(
  connectionId: number,
  repoId: number,
  options: { fetcher?: FetchLike, forceFull?: boolean } = {},
): Promise<SyncRepoResult> {
  const conn = ((await db.unsafe('SELECT * FROM github_connections WHERE id = ? LIMIT 1', [connectionId])) as unknown as GithubConnectionRow[])[0]
  const repo = ((await db.unsafe('SELECT * FROM github_repos WHERE id = ? AND connection_id = ? LIMIT 1', [repoId, connectionId])) as unknown as GithubRepoRow[])[0]
  if (!conn || !repo)
    throw new Error('GitHub repository or connection not found')

  const token = decryptSecret(conn.access_token)
  const { board, columns } = await ensureBoardForRepo(conn.workspace_id, repo)
  const res = await listRepoIssues(token, repo.full_name, {
    state: 'all',
    etag: options.forceFull ? null : repo.etag,
    fetcher: options.fetcher,
  })

  const now = new Date().toISOString()
  if (res.notModified) {
    await db.unsafe('UPDATE github_repos SET last_synced_at = ?, updated_at = ? WHERE id = ?', [now, now, repo.id])
    return { repo: repo.full_name, notModified: true, created: 0, updated: 0, commentsSynced: 0, boardId: board.id }
  }

  let created = 0
  let updated = 0
  let commentsSynced = 0

  for (const issue of res.issues) {
    const isPr = Boolean(issue.pull_request)
    if (isPr && !conn.sync_prs)
      continue

    const labels = normalizeLabels(issue.labels)
    const priority = inferPriorityFromLabels(labels)
    const cardType = inferCardTypeFromLabels(labels)
    const targetCol = pickColumnForIssue(columns, issue.state, labels)
    const assignee = issue.assignee || issue.assignees?.[0] || null

    const existing = ((await db.unsafe(
      'SELECT * FROM cards WHERE github_repo = ? AND github_issue_number = ? LIMIT 1',
      [repo.full_name, issue.number],
    )) as unknown as any[])[0]

    let cardId: number
    if (existing) {
      await db.unsafe(
        `UPDATE cards
            SET title = ?, description = ?, priority = ?, card_type = ?, labels_json = ?,
                assignee_name = COALESCE(?, assignee_name), assignee_avatar = COALESCE(?, assignee_avatar),
                column_id = ?, github_state = ?, github_url = ?, github_sync_status = 'synced',
                github_sync_error = NULL, github_updated_at = ?, github_synced_at = ?, updated_at = ?
          WHERE id = ?`,
        [
          issue.title.slice(0, 255),
          issue.body ?? '',
          priority,
          cardType,
          JSON.stringify(labels),
          assignee?.login ?? null,
          assignee?.avatar_url ?? null,
          targetCol.id,
          issue.state,
          issue.html_url,
          issue.updated_at,
          now,
          now,
          existing.id,
        ],
      )
      cardId = existing.id
      updated++
    }
    else {
      const key = `${repo.name.slice(0, 8).toUpperCase()}#${issue.number}`
      const posRow = ((await db.unsafe('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE column_id = ?', [targetCol.id])) as unknown as Array<{ pos: number }>)[0]
      await db.unsafe(
        `INSERT INTO cards (
           board_id, column_id, sprint_id, card_key, title, description, priority, card_type, position,
           assignee_name, assignee_avatar, labels_json, is_archived,
           github_repo, github_issue_number, github_issue_id, github_url, github_state, github_is_pr,
           github_sync_status, github_updated_at, github_synced_at, created_at, updated_at
         ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 'synced', ?, ?, ?, ?)`,
        [
          board.id,
          targetCol.id,
          key.slice(0, 32),
          issue.title.slice(0, 255),
          issue.body ?? '',
          priority,
          cardType,
          Number(posRow?.pos ?? 0),
          assignee?.login ?? null,
          assignee?.avatar_url ?? null,
          JSON.stringify(labels),
          repo.full_name,
          issue.number,
          String(issue.id),
          issue.html_url,
          issue.state,
          isPr ? 1 : 0,
          issue.updated_at,
          now,
          issue.created_at || now,
          now,
        ],
      )
      const inserted = ((await db.unsafe(
        'SELECT id FROM cards WHERE github_repo = ? AND github_issue_number = ? LIMIT 1',
        [repo.full_name, issue.number],
      )) as unknown as Array<{ id: number }>)[0]
      if (!inserted)
        continue
      cardId = inserted.id
      created++
    }

    if (issue.comments > 0) {
      const ghComments = await listIssueComments(token, repo.full_name, issue.number, options.fetcher).catch(() => [])
      for (const c of ghComments) {
        const exists = ((await db.unsafe('SELECT id FROM card_comments WHERE github_comment_id = ? LIMIT 1', [String(c.id)])) as unknown as Array<{ id: number }>)[0]
        if (!exists && c.body) {
          await db.unsafe(
            `INSERT INTO card_comments (card_id, user_id, author_name, author_avatar, body, posted_to_github, github_comment_id, github_url, created_at, updated_at)
             VALUES (?, NULL, ?, ?, ?, 1, ?, ?, ?, ?)`,
            [cardId, c.user?.login || 'github', c.user?.avatar_url || null, c.body, String(c.id), c.html_url, c.created_at || now, now],
          )
          commentsSynced++
        }
      }
    }
  }

  await db.unsafe(
    'UPDATE github_repos SET etag = ?, last_synced_at = ?, updated_at = ? WHERE id = ?',
    [res.etag, now, now, repo.id],
  )

  return { repo: repo.full_name, notModified: false, created, updated, commentsSynced, boardId: board.id }
}

/** Sync all enabled repositories for a connection (optionally enabling all non-archived repos first). */
export async function syncAllEnabledRepos(
  connectionId: number,
  options: { fetcher?: FetchLike, enableAll?: boolean, forceFull?: boolean, actorName?: string } = {},
): Promise<{ reposSynced: number, created: number, updated: number, commentsSynced: number, errors: string[], results: SyncRepoResult[] }> {
  const conn = ((await db.unsafe('SELECT * FROM github_connections WHERE id = ? LIMIT 1', [connectionId])) as unknown as GithubConnectionRow[])[0]
  if (!conn)
    throw new Error('GitHub connection not found')

  if (options.enableAll) {
    await db.unsafe(
      'UPDATE github_repos SET sync_enabled = 1 WHERE connection_id = ? AND is_archived = 0',
      [connectionId],
    )
  }

  const repos = ((await db.unsafe(
    'SELECT * FROM github_repos WHERE connection_id = ? AND sync_enabled = 1 ORDER BY open_issues_count DESC, id ASC',
    [connectionId],
  )) as unknown as GithubRepoRow[]) ?? []

  const results: SyncRepoResult[] = []
  const errors: string[] = []
  let created = 0
  let updated = 0
  let commentsSynced = 0

  for (const repo of repos) {
    try {
      const r = await syncSingleRepo(connectionId, repo.id, { fetcher: options.fetcher, forceFull: options.forceFull })
      results.push(r)
      created += r.created
      updated += r.updated
      commentsSynced += r.commentsSynced
    }
    catch (err) {
      errors.push(`${repo.full_name}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const now = new Date().toISOString()
  const summary = `Synced ${results.length} repo(s): ${created} created, ${updated} updated${errors.length ? ` (${errors.length} failed)` : ''}.`
  await db.unsafe(
    'UPDATE github_connections SET last_synced_at = ?, last_sync_status = ?, last_sync_summary = ?, updated_at = ? WHERE id = ?',
    [now, errors.length ? 'partial' : 'ok', summary.slice(0, 500), now, connectionId],
  )

  await recordActivity({
    workspaceId: conn.workspace_id,
    actorName: options.actorName || `@${conn.account_login}`,
    action: 'github.synced',
    summary,
  })

  return { reposSynced: results.length, created, updated, commentsSynced, errors, results }
}

/** Push a ProjectsHQ card to GitHub (creating a new issue if unlinked, or patching state/title/body/labels if linked). */
export async function pushCardToGitHub(
  cardId: number,
  options: { targetRepo?: string | null, fetcher?: FetchLike, actorName?: string } = {},
): Promise<{ card: any, action: 'created' | 'updated' }> {
  const card = ((await db.unsafe(
    `SELECT c.*, b.workspace_id, b.github_repo_full_name AS board_github_repo,
            col.github_state_mapping, col.github_label_mapping
       FROM cards c
       JOIN boards b ON b.id = c.board_id
       JOIN board_columns col ON col.id = c.column_id
      WHERE c.id = ? LIMIT 1`,
    [cardId],
  )) as unknown as any[])[0]

  if (!card)
    throw new Error('Card not found')

  const conn = await getWorkspaceConnection(card.workspace_id)
  if (!conn)
    throw new Error('No GitHub account connected for this workspace')

  const repoFullName = options.targetRepo || card.github_repo || card.board_github_repo
  if (!repoFullName)
    throw new Error('Select a GitHub repository to post this card to')

  const token = decryptSecret(conn.access_token)
  const labels: CardLabel[] = (() => {
    try {
      const parsed = JSON.parse(card.labels_json || '[]')
      return Array.isArray(parsed) ? parsed : []
    }
    catch {
      return []
    }
  })()

  const labelNames = new Set(labels.map(l => l.name))
  if (card.github_label_mapping)
    labelNames.add(String(card.github_label_mapping))

  const desiredState: 'open' | 'closed' = card.github_state_mapping === 'closed' ? 'closed' : 'open'
  const now = new Date().toISOString()

  try {
    if (!card.github_issue_number) {
      const issue = await createGitHubIssue(
        token,
        repoFullName,
        {
          title: card.title,
          body: card.description || '',
          labels: [...labelNames],
        },
        options.fetcher,
      )
      await db.unsafe(
        `UPDATE cards
            SET github_repo = ?, github_issue_number = ?, github_issue_id = ?, github_url = ?,
                github_state = ?, github_sync_status = 'synced', github_sync_error = NULL,
                github_updated_at = ?, github_synced_at = ?, updated_at = ?
          WHERE id = ?`,
        [repoFullName, issue.number, String(issue.id), issue.html_url, issue.state, issue.updated_at || now, now, now, card.id],
      )

      await recordActivity({
        workspaceId: card.workspace_id,
        boardId: card.board_id,
        cardId: card.id,
        actorName: options.actorName || `@${conn.account_login}`,
        action: 'github.issue_created',
        summary: `Posted ${card.card_key} to GitHub as ${repoFullName}#${issue.number}.`,
      })

      const refreshed = ((await db.unsafe('SELECT * FROM cards WHERE id = ? LIMIT 1', [card.id])) as unknown as any[])[0]
      return { card: refreshed, action: 'created' }
    }

    const issue = await updateGitHubIssue(
      token,
      repoFullName,
      Number(card.github_issue_number),
      {
        title: card.title,
        body: card.description || '',
        state: desiredState,
        labels: [...labelNames],
      },
      options.fetcher,
    )

    await db.unsafe(
      `UPDATE cards
          SET github_state = ?, github_url = ?, github_sync_status = 'synced',
              github_sync_error = NULL, github_updated_at = ?, github_synced_at = ?, updated_at = ?
        WHERE id = ?`,
      [issue.state, issue.html_url, issue.updated_at || now, now, now, card.id],
    )

    const refreshed = ((await db.unsafe('SELECT * FROM cards WHERE id = ? LIMIT 1', [card.id])) as unknown as any[])[0]
    return { card: refreshed, action: 'updated' }
  }
  catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    await db.unsafe(
      'UPDATE cards SET github_sync_status = \'error\', github_sync_error = ?, updated_at = ? WHERE id = ?',
      [msg.slice(0, 500), now, card.id],
    )
    throw err
  }
}

/** Post a ProjectsHQ comment to its card's linked GitHub issue. */
export async function pushCommentToGitHub(
  commentId: number,
  options: { fetcher?: FetchLike } = {},
): Promise<any> {
  const row = ((await db.unsafe(
    `SELECT cm.*, c.github_repo, c.github_issue_number, b.workspace_id
       FROM card_comments cm
       JOIN cards c ON c.id = cm.card_id
       JOIN boards b ON b.id = c.board_id
      WHERE cm.id = ? LIMIT 1`,
    [commentId],
  )) as unknown as any[])[0]

  if (!row || !row.github_repo || !row.github_issue_number)
    throw new Error('Card is not linked to a GitHub issue')

  const conn = await getWorkspaceConnection(row.workspace_id)
  if (!conn)
    throw new Error('No GitHub account connected for this workspace')

  const token = decryptSecret(conn.access_token)
  const ghComment = await createGitHubComment(
    token,
    row.github_repo,
    Number(row.github_issue_number),
    row.body,
    options.fetcher,
  )

  const now = new Date().toISOString()
  await db.unsafe(
    'UPDATE card_comments SET posted_to_github = 1, github_comment_id = ?, github_url = ?, updated_at = ? WHERE id = ?',
    [String(ghComment.id), ghComment.html_url, now, commentId],
  )
  return ((await db.unsafe('SELECT * FROM card_comments WHERE id = ? LIMIT 1', [commentId])) as unknown as any[])[0]
}

/** Handle real-time inbound GitHub webhook events (`issues`, `issue_comment`). */
export async function processGitHubWebhook(
  eventName: string,
  payload: Record<string, any>,
): Promise<{ handled: boolean, summary: string }> {
  const fullName = String(payload?.repository?.full_name || '').trim()
  if (!fullName)
    return { handled: false, summary: 'No repository in webhook payload' }

  const repos = ((await db.unsafe(
    `SELECT r.*, c.workspace_id
       FROM github_repos r
       JOIN github_connections c ON c.id = r.connection_id
      WHERE r.full_name = ? AND r.sync_enabled = 1`,
    [fullName],
  )) as unknown as Array<GithubRepoRow & { workspace_id: number }>) ?? []

  if (repos.length === 0)
    return { handled: false, summary: `Repository ${fullName} is not enabled for sync` }

  const now = new Date().toISOString()

  if (eventName === 'issues' && payload?.issue?.number) {
    const issue = payload.issue as GitHubIssue
    const labels = normalizeLabels(issue.labels)
    const priority = inferPriorityFromLabels(labels)
    const cardType = inferCardTypeFromLabels(labels)
    const assignee = issue.assignee || issue.assignees?.[0] || null

    for (const repo of repos) {
      const { board, columns } = await ensureBoardForRepo(repo.workspace_id, repo)
      const targetCol = pickColumnForIssue(columns, issue.state, labels)
      const existing = ((await db.unsafe(
        'SELECT id FROM cards WHERE github_repo = ? AND github_issue_number = ? LIMIT 1',
        [fullName, issue.number],
      )) as unknown as Array<{ id: number }>)[0]

      if (existing) {
        await db.unsafe(
          `UPDATE cards
              SET title = ?, description = ?, priority = ?, card_type = ?, labels_json = ?,
                  column_id = ?, github_state = ?, github_url = ?, github_sync_status = 'synced',
                  github_updated_at = ?, github_synced_at = ?, updated_at = ?
            WHERE id = ?`,
          [issue.title.slice(0, 255), issue.body ?? '', priority, cardType, JSON.stringify(labels), targetCol.id, issue.state, issue.html_url, issue.updated_at || now, now, now, existing.id],
        )
      }
      else {
        const key = `${repo.name.slice(0, 8).toUpperCase()}#${issue.number}`
        await db.unsafe(
          `INSERT INTO cards (
             board_id, column_id, sprint_id, card_key, title, description, priority, card_type, position,
             assignee_name, assignee_avatar, labels_json, is_archived,
             github_repo, github_issue_number, github_issue_id, github_url, github_state, github_is_pr,
             github_sync_status, github_updated_at, github_synced_at, created_at, updated_at
           ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, ?, ?, ?, ?, ?, 0, 'synced', ?, ?, ?, ?)`,
          [
            board.id,
            targetCol.id,
            key.slice(0, 32),
            issue.title.slice(0, 255),
            issue.body ?? '',
            priority,
            cardType,
            assignee?.login ?? null,
            assignee?.avatar_url ?? null,
            JSON.stringify(labels),
            fullName,
            issue.number,
            String(issue.id),
            issue.html_url,
            issue.state,
            issue.updated_at || now,
            now,
            issue.created_at || now,
            now,
          ],
        )
      }
    }
    return { handled: true, summary: `Synced webhook issue ${fullName}#${issue.number} (${payload.action || 'updated'})` }
  }

  if (eventName === 'issue_comment' && payload?.issue?.number && payload?.comment?.id) {
    const card = ((await db.unsafe(
      'SELECT id FROM cards WHERE github_repo = ? AND github_issue_number = ? LIMIT 1',
      [fullName, Number(payload.issue.number)],
    )) as unknown as Array<{ id: number }>)[0]
    if (!card)
      return { handled: false, summary: `Card not found for ${fullName}#${payload.issue.number}` }

    const commentId = String(payload.comment.id)
    const exists = ((await db.unsafe('SELECT id FROM card_comments WHERE github_comment_id = ? LIMIT 1', [commentId])) as unknown as Array<{ id: number }>)[0]
    if (!exists) {
      await db.unsafe(
        `INSERT INTO card_comments (card_id, user_id, author_name, author_avatar, body, posted_to_github, github_comment_id, github_url, created_at, updated_at)
         VALUES (?, NULL, ?, ?, ?, 1, ?, ?, ?, ?)`,
        [
          card.id,
          payload.comment.user?.login || 'github',
          payload.comment.user?.avatar_url || null,
          String(payload.comment.body || ''),
          commentId,
          payload.comment.html_url || null,
          payload.comment.created_at || now,
          now,
        ],
      )
    }
    return { handled: true, summary: `Synced comment ${commentId} on ${fullName}#${payload.issue.number}` }
  }

  return { handled: false, summary: `Ignored event ${eventName}` }
}
