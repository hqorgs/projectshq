import type { RepoSync, SyncSummary } from '../../../resources/shared/contracts'
import { db } from '@stacksjs/database/runtime'
import { log } from '@stacksjs/logging'
import { recordActivity } from '../../Support/access'
import { publishWorkspaceEvent } from '../../Support/events'
import { decryptSecret } from '../../Support/crypto'
import { ensureBoardForRepo } from './boards'
import { type FetchLike, GitHubRequestError, listIssueComments, listRepoIssues } from './client'
import { importComment, importIssue } from './inbound'
import { concurrently, connection, type GithubRepoRow, message, rows, withRepository } from './repository'

export type { RepoSync as SyncRepoResult } from '../../../resources/shared/contracts'
export { type CardLabel, ensureBoardForRepo, inferCardTypeFromLabels, inferPriorityFromLabels, pickColumnForIssue, remapRepository } from './boards'
export { connectGitHubAccount, discoverRepositories } from './discovery'
export { processGitHubWebhook } from './inbound'
export { pushCardToGitHub, pushCommentEditToGitHub, pushCommentToGitHub, syncSprintToGitHubMilestone } from './push'
export { getWorkspaceConnection, type GithubConnectionRow, type GithubRepoRow } from './repository'

interface SyncOptions {
  fetcher?: FetchLike
  forceFull?: boolean
}

export async function syncSingleRepo(connectionId: number, repoId: number, options: SyncOptions = {}): Promise<RepoSync> {
  return withRepository(connectionId, repoId, async (job) => {
    const { conn, repo, lease } = job
    const token = decryptSecret(conn.access_token)
    const remote = await listRepoIssues(token, repo.full_name, {
      etag: options.forceFull ? null : repo.etag,
      fetcher: options.fetcher,
    })

    const destination = await lease.commit(() => ensureBoardForRepo(conn.workspace_id, repo))
    const result: RepoSync = {
      repo: repo.full_name,
      boardId: destination.board.id,
      notModified: remote.notModified,
      checked: remote.issues.length,
      created: 0,
      updated: 0,
      changed: 0,
      skipped: 0,
      failed: 0,
      commentsSynced: 0,
      errors: [],
    }

    const threads = new Map<number, number>()
    for (let start = 0; start < remote.issues.length; start += 50) {
      const batch = remote.issues.slice(start, start + 50)
      const outcomes = await lease.commit(async () => {
        const imported = []
        for (const issue of batch) {
          if (!issue.pull_request || conn.sync_prs)
            imported.push({ issue, ...await importIssue(job, destination, issue) })
        }
        return imported
      })
      result.skipped += batch.length - outcomes.length
      for (const { id, change, issue } of outcomes) {
        result[change]++
        if (issue.comments > 0)
          threads.set(issue.number, id)
      }
    }
    result.changed = result.created + result.updated

    // An ETag describes the issues endpoint only. Keep incomplete thread work
    // independently, including after a crash between the pull and final commit.
    if (repo.comments_pending) {
      const retry = await rows<{ id: number, github_issue_number: number }>(
        `SELECT id, github_issue_number FROM cards WHERE github_workspace_id = ? AND github_repo_id = ?
         AND github_issue_number IS NOT NULL AND (github_is_pr = 0 OR ? = 1)`,
        [conn.workspace_id, repo.github_repo_id, conn.sync_prs],
      )
      for (const card of retry)
        threads.set(card.github_issue_number, card.id)
    }
    if (threads.size) {
      await lease.commit(async () => {
        await db.unsafe('UPDATE github_repos SET comments_pending = 1 WHERE id = ?', [repo.id])
      })
      let limited = false
      await concurrently([...threads], 3, async ([number, cardId]) => {
        // The threads left over stay pending, and the next sync reads them.
        if (limited)
          return
        try {
          const comments = await listIssueComments(token, repo.full_name, number, options.fetcher)
          const changed = await lease.commit(async () => {
            let count = 0
            for (const comment of comments) {
              if (await importComment(cardId, comment))
                count++
            }
            return count
          })
          result.commentsSynced += changed
        }
        catch (err) {
          limited ||= isLimited(err)
          result.failed++
          result.errors.push(`${repo.full_name}#${number} comments: ${message(err)}`)
        }
      })
    }

    await lease.commit(async () => {
      const now = new Date().toISOString()
      // A concurrent change to the PR filter requires an unfiltered read next time.
      await db.unsafe(`UPDATE github_repos SET etag = CASE WHEN
        (SELECT sync_prs FROM github_connections WHERE id = ?) IS ? THEN ? ELSE NULL END,
        comments_pending = ?, last_synced_at = ?, updated_at = ? WHERE id = ?`,
      [conn.id, conn.sync_prs, remote.etag, result.failed ? 1 : 0, now, now, repo.id])
    })
    return result
  })
}

function isLimited(error: unknown): boolean {
  return error instanceof GitHubRequestError && error.limited
}

function count(value: number, noun: string): string {
  return `${value} ${noun}${value === 1 ? '' : 's'}`
}

/** What a sync did, in the words the apps show under the account name. */
function describeSync(total: SyncSummary, repos: number, limited: boolean): string {
  const all = repos === 1 ? '1 repository' : `${repos} repositories`
  const reach = total.reposSynced === repos ? `Synced ${all}.` : `Synced ${total.reposSynced} of ${all}.`
  if (limited)
    return `${reach} GitHub's request limit was reached, so the rest will sync when it resets, within the hour.`
  const parts = [
    total.created && `${count(total.created, 'issue')} added`,
    total.updated && `${count(total.updated, 'issue')} updated`,
    total.commentsSynced && `${count(total.commentsSynced, 'comment')} updated`,
  ].filter(Boolean)
  const changes = parts.length ? `${parts.join(', ')}.` : total.failed ? '' : 'Nothing new.'
  const problem = total.failed ? `${count(total.failed, 'problem')}, starting with ${total.errors[0]}` : ''
  return [reach, changes, problem].filter(Boolean).join(' ')
}

export async function syncAllEnabledRepos(
  connectionId: number,
  options: SyncOptions & { enableAll?: boolean, actorName?: string } = {},
): Promise<SyncSummary> {
  const conn = await connection(connectionId)
  if (options.enableAll)
    await db.unsafe('UPDATE github_repos SET sync_enabled = 1 WHERE connection_id = ? AND is_archived = 0', [connectionId])

  const repos = await rows<GithubRepoRow>(
    `SELECT * FROM github_repos WHERE connection_id = ? AND sync_enabled = 1 AND is_archived = 0
     ORDER BY open_issues_count DESC, id`,
    [connectionId],
  )
  const total: SyncSummary = {
    reposSynced: 0, created: 0, updated: 0, commentsSynced: 0, checked: 0,
    changed: 0, skipped: 0, failed: 0, errors: [], results: [],
  }

  // Once GitHub refuses requests it refuses them all, and asking again only prolongs it.
  let limited = false
  await concurrently(repos, 3, async (repo) => {
    if (limited)
      return
    try {
      const result = await syncSingleRepo(connectionId, repo.id, options)
      total.results.push(result)
      total.errors.push(...result.errors)
      if (!result.failed)
        total.reposSynced++
      for (const key of ['created', 'updated', 'commentsSynced', 'checked', 'changed', 'skipped', 'failed'] as const)
        total[key] += result[key]
    }
    catch (err) {
      limited ||= isLimited(err)
      total.failed++
      total.errors.push(`${repo.full_name}: ${message(err)}`)
    }
  })
  const now = new Date().toISOString()
  const summary = describeSync(total, repos.length, limited)
  const status = total.failed ? total.results.length ? 'partial' : 'error' : 'ok'
  await db.unsafe(
    `UPDATE github_connections SET last_synced_at = ?, last_sync_status = ?, last_sync_summary = ?, updated_at = ?
     WHERE id = ? AND access_token = ?`,
    [now, status, summary, now, connectionId, conn.access_token],
  )
  await recordActivity({
    workspaceId: conn.workspace_id,
    actorName: options.actorName || `@${conn.account_login}`,
    action: 'github.synced',
    summary,
  })
  if (total.changed > 0 || total.commentsSynced > 0) {
    publishWorkspaceEvent({
      type: 'github.synced',
      workspaceId: conn.workspace_id,
      actorName: options.actorName || `@${conn.account_login}`,
    })
  }
  return total
}

/** The scheduled callback and manual action share one interval-aware due query. */
export async function syncDueConnections(options: { fetcher?: FetchLike, now?: Date } = {}) {
  const now = options.now ?? new Date()
  const due = await rows<{ id: number, since: number, sync_interval_minutes: number }>(
    `SELECT id, unixepoch(COALESCE(last_synced_at, created_at)) AS since,
       COALESCE(sync_interval_minutes, 5) AS sync_interval_minutes FROM github_connections
     WHERE auto_sync_enabled = 1 AND (last_synced_at IS NULL
       OR unixepoch(?) - unixepoch(last_synced_at) >= COALESCE(sync_interval_minutes, 5) * 60)`,
    [now.toISOString()],
  )
  let syncedConnections = 0
  let missedConnections = 0
  await concurrently(due, 2, async (conn) => {
    if (conn.since && now.getTime() - conn.since * 1000 > conn.sync_interval_minutes * 120_000) {
      missedConnections++
      log.warn(`[ProjectsHQ] GitHub connection ${conn.id} missed its scheduled sync interval`)
    }
    try {
      const result = await syncAllEnabledRepos(conn.id, { fetcher: options.fetcher })
      if (!result.failed)
        syncedConnections++
      else
        log.error(`[ProjectsHQ] GitHub connection ${conn.id} had ${result.failed} sync failures`)
    }
    catch (err) {
      log.error(`[ProjectsHQ] GitHub connection ${conn.id} sync failed`, err)
    }
  })
  const failedConnections = due.length - syncedConnections
  return { ok: failedConnections === 0, syncedConnections, failedConnections, missedConnections }
}
