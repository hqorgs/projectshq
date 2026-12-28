import { db } from '@stacksjs/database/runtime'
import { recordActivity } from '../../Support/access'
import { decryptSecret, encryptSecret } from '../../Support/crypto'
import { type FetchLike, getAuthenticatedUser, type GitHubRepository, GitHubRequestError, listAccessibleRepos, listOrgRepos, listUserOrgs } from './client'
import { concurrently, connection, getWorkspaceConnection, type GithubConnectionRow, type GithubRepoRow, rows } from './repository'

interface Discovery {
  repos: Map<string, GitHubRepository>
  failed: string[]
}

async function discover(token: string, watched: string[], fetcher?: FetchLike): Promise<Discovery> {
  const repos = new Map<string, GitHubRepository>()
  const failed: string[] = []
  const orgs = [...new Set(watched.map(o => o.trim().toLowerCase()).filter(Boolean))]
  let fatalError: GitHubRequestError | null = null
  await concurrently(orgs, 3, async (org) => {
    if (fatalError)
      return
    try {
      for (const repo of await listOrgRepos(token, org, { fetcher }))
        repos.set(String(repo.id), repo)
    }
    catch (err) {
      if (err instanceof GitHubRequestError && (err.unauthorized || err.limited)) {
        fatalError ??= err
        return
      }
      failed.push(org)
    }
  })
  if (fatalError)
    throw fatalError

  if (!orgs.length || failed.length) {
    // A user's accessible list can recover repositories from a failed org
    // endpoint. It cannot prove that org's full inventory was returned.
    try {
      for (const repo of await listAccessibleRepos(token, { fetcher })) {
        if (!orgs.length || failed.includes(repo.owner.login.toLowerCase()))
          repos.set(String(repo.id), repo)
      }
    }
    catch (err) {
      if ((err instanceof GitHubRequestError && (err.unauthorized || err.limited)) || !failed.length)
        throw err
    }
  }
  return { repos, failed }
}

function incomplete(failed: string[]): Error {
  return new Error(`Repository discovery incomplete for ${failed.join(', ')}. Check organization access and retry.`)
}

/** Run after discovery, inside one transaction. Never prune from an incomplete list. */
async function reconcile(conn: GithubConnectionRow, discovery: Discovery, autoEnable = false): Promise<GithubRepoRow[]> {
  const { repos, failed } = discovery
  const now = new Date().toISOString()
  const previous = await rows<GithubRepoRow>('SELECT * FROM github_repos WHERE connection_id = ?', [conn.id])
  const occupied = await rows(
    `SELECT id FROM github_repos WHERE connection_id = ? AND sync_lock IS NOT NULL
     AND unixepoch(sync_lock_at) > unixepoch('now', '-90 seconds') LIMIT 1`,
    [conn.id],
  )
  if (occupied.length)
    throw new Error('Wait for GitHub sync to finish before changing the connection or repository list')

  // Release old names before the upserts, including swaps and name reuse.
  for (const old of previous) {
    const repo = repos.get(old.github_repo_id)
    if (!repo && !failed.length)
      await db.unsafe('DELETE FROM github_repos WHERE id = ?', [old.id])
    if (!repo || old.full_name === repo.full_name)
      continue
    await db.unsafe('UPDATE github_repos SET full_name = ?, etag = NULL WHERE id = ?', [`#renaming-${old.id}`, old.id])
    await db.unsafe(
      `UPDATE cards SET github_repo = ?, github_url = replace(github_url, ?, ?), github_pr_url = replace(github_pr_url, ?, ?)
       WHERE github_workspace_id = ? AND github_repo_id = ?`,
      [repo.full_name, `/${old.full_name}/`, `/${repo.full_name}/`, `/${old.full_name}/`, `/${repo.full_name}/`, conn.workspace_id, old.github_repo_id],
    )
    await db.unsafe(
      'UPDATE boards SET github_repo_full_name = ? WHERE workspace_id = ? AND id = ? AND github_repo_full_name = ?',
      [repo.full_name, conn.workspace_id, old.board_id, old.full_name],
    )
  }

  for (const repo of repos.values()) {
    await db.unsafe(
      `INSERT INTO github_repos (connection_id, github_repo_id, full_name, owner, name, description, html_url,
        is_private, is_archived, default_branch, open_issues_count, sync_enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(connection_id, github_repo_id) DO UPDATE SET full_name = excluded.full_name, owner = excluded.owner,
        name = excluded.name, description = excluded.description, html_url = excluded.html_url, is_private = excluded.is_private,
        is_archived = excluded.is_archived, default_branch = excluded.default_branch, open_issues_count = excluded.open_issues_count,
        sync_enabled = CASE WHEN excluded.is_archived THEN 0 ELSE github_repos.sync_enabled END, updated_at = excluded.updated_at`,
      [
        conn.id, String(repo.id), repo.full_name, repo.owner.login, repo.name, repo.description ?? null, repo.html_url || null,
        repo.private ? 1 : 0, repo.archived ? 1 : 0, repo.default_branch || 'main', repo.open_issues_count || 0,
        autoEnable && !repo.archived && repo.open_issues_count > 0 ? 1 : 0, now, now,
      ],
    )
  }
  if (failed.length) {
    await db.unsafe("UPDATE github_connections SET last_sync_status = 'partial', last_sync_summary = ? WHERE id = ?",
      [incomplete(failed).message.slice(0, 500), conn.id])
  }
  return rows<GithubRepoRow>(
    `SELECT id, connection_id, board_id, github_repo_id, full_name, owner, name, description, html_url, is_private, is_archived,
     default_branch, open_issues_count, sync_enabled, auto_create_board, etag, comments_pending,
     issues_since, comments_since, last_synced_at
     FROM github_repos WHERE connection_id = ? ORDER BY sync_enabled DESC, open_issues_count DESC, full_name`,
    [conn.id],
  )
}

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
  if (!input.accessToken.trim())
    throw new Error('A GitHub personal access token is required')
  const token = encryptSecret(input.accessToken)
  const { user, scopes } = await getAuthenticatedUser(input.accessToken, input.fetcher)
  const orgs = (await listUserOrgs(input.accessToken, input.fetcher)).map(o => o.login)
  const watched = input.watchedOrgs ?? []
  const discovery = await discover(input.accessToken, watched, input.fetcher)
  if (discovery.failed.length)
    throw incomplete(discovery.failed)

  return db.transaction(async () => {
    const previous = await getWorkspaceConnection(input.workspaceId)
    const switched = previous && (previous.github_user_id
      ? previous.github_user_id !== String(user.id)
      : previous.account_login.toLowerCase() !== user.login.toLowerCase())
    const webhook = input.webhookSecret ? encryptSecret(input.webhookSecret) : switched ? null : previous?.webhook_secret ?? null
    const now = new Date().toISOString()
    const [conn] = await rows<GithubConnectionRow>(
      `INSERT INTO github_connections (workspace_id, user_id, github_user_id, account_login, account_avatar, access_token,
         token_scopes, watched_orgs_json, auto_sync_enabled, auto_push_enabled, sync_prs, webhook_secret, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id) DO UPDATE SET user_id = excluded.user_id, github_user_id = excluded.github_user_id,
         account_login = excluded.account_login, account_avatar = excluded.account_avatar, access_token = excluded.access_token,
         token_scopes = excluded.token_scopes, watched_orgs_json = excluded.watched_orgs_json, auto_sync_enabled = excluded.auto_sync_enabled,
         auto_push_enabled = excluded.auto_push_enabled, sync_prs = excluded.sync_prs, webhook_secret = excluded.webhook_secret,
         last_synced_at = NULL, last_sync_status = NULL, last_sync_summary = NULL, updated_at = excluded.updated_at RETURNING *`,
      [input.workspaceId, input.userId, String(user.id), user.login, user.avatar_url || null, token, scopes,
        JSON.stringify(watched), input.autoSyncEnabled === false ? 0 : 1, input.autoPushEnabled === false ? 0 : 1,
        input.syncPrs ? 1 : 0, webhook, now, now],
    )
    if (!conn)
      throw new Error('Could not save GitHub connection')
    if (switched)
      await db.unsafe('UPDATE github_repos SET sync_enabled = 0, etag = NULL, last_synced_at = NULL WHERE connection_id = ?', [conn.id])
    else if (previous?.sync_prs !== conn.sync_prs)
      await db.unsafe('UPDATE github_repos SET etag = NULL WHERE connection_id = ?', [conn.id])
    const repos = await reconcile(conn, discovery)
    await recordActivity({
      workspaceId: input.workspaceId,
      actorUserId: input.userId,
      actorName: input.actorName,
      action: 'github.connected',
      summary: `Connected GitHub account @${user.login} and discovered ${repos.length} repositories.${switched ? ' Enable repositories to resume sync.' : ''}`,
    })
    return { connection: conn, orgs, repos }
  })
}

export async function discoverRepositories(
  connectionId: number,
  options: { fetcher?: FetchLike, autoEnableWithIssues?: boolean } = {},
): Promise<GithubRepoRow[]> {
  const conn = await connection(connectionId)
  const watched = JSON.parse(conn.watched_orgs_json || '[]')
  let discovery: Discovery
  try {
    discovery = await discover(decryptSecret(conn.access_token), watched, options.fetcher)
  }
  catch (err) {
    if (err instanceof GitHubRequestError && (err.unauthorized || err.limited)) {
      await db.unsafe(
        "UPDATE github_connections SET last_sync_status = 'error', last_sync_summary = ?, updated_at = ? WHERE id = ? AND access_token = ?",
        [err.message.slice(0, 500), new Date().toISOString(), connectionId, conn.access_token],
      )
    }
    throw err
  }
  const repos = await db.transaction(async () => {
    const latest = await connection(connectionId)
    if (latest.access_token !== conn.access_token || latest.watched_orgs_json !== conn.watched_orgs_json)
      throw new Error('GitHub settings changed during discovery. Please retry.')
    return reconcile(conn, discovery, options.autoEnableWithIssues)
  })
  if (discovery.failed.length)
    throw incomplete(discovery.failed)
  return repos
}
