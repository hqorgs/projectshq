import type { ColumnRow } from '../../Support/access'
import type { GitHubComment, GitHubIssue } from './client'
import type { RepositoryJob } from './repository'
import { db } from '@stacksjs/database/runtime'
import { resolveCompletedAt } from '../../Support/access'
import { compactLane } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'
import { safeJsonArray } from '../../Support/presenters'
import { boardColumns, ensureBoardForRepo, inferCardTypeFromLabels, inferPriorityFromLabels, normalizeLabels, pickColumnForIssue } from './boards'
import { rows, withRepository } from './repository'

type Destination = Awaited<ReturnType<typeof ensureBoardForRepo>>
/** `held` is an issue left alone because an edit made here has not reached GitHub yet. */
type IssueOutcome = { id: number, change: 'created' | 'updated' | 'skipped', held?: boolean }

// GitHub has no create idempotency key. A hidden operation marker lets us
// reconcile a lost response without ever issuing a second, ambiguous POST.
export function marker(id: string): string {
  return `<!-- projectshq:${id} -->`
}

function operationId(body: string): string | undefined {
  return body.match(/<!-- projectshq:([0-9a-f-]{36}) -->$/)?.[1]
}

async function findCard(job: RepositoryJob, number: number) {
  const [card] = await rows<{
    id: number
    board_id: number
    column_id: number
    workspace_id: number
    completed_at: string | null
    github_issue_id: string | null
    github_updated_at: string | null
    github_sync_status: string
    github_state: string | null
    labels_json: string | null
    priority: string
    card_type: string
  }>(
    `SELECT c.id, c.board_id, c.column_id, c.completed_at, c.github_issue_id, c.github_updated_at, c.github_sync_status,
            c.github_state, c.labels_json, c.priority, c.card_type, b.workspace_id FROM cards c JOIN boards b ON b.id = c.board_id
     WHERE c.github_workspace_id = ? AND c.github_repo_id = ? AND c.github_issue_number = ?`,
    [job.conn.workspace_id, job.repo.github_repo_id, number],
  )
  if (card && card.workspace_id !== job.conn.workspace_id)
    throw new Error('Resolve the mismatched board before syncing this issue')
  return card
}

/** Shared conditional write for polls and webhook deliveries. Caller owns the repo lease and transaction. */
export async function importIssue(job: RepositoryJob, destination: Destination, issue: GitHubIssue): Promise<IssueOutcome> {
  const { conn, repo } = job
  if (!issue.number || !issue.id || !Number.isFinite(Date.parse(issue.updated_at)))
    throw new Error('Missing GitHub issue identity or revision')
  const current = await findCard(job, issue.number)
  if (current?.github_issue_id && current.github_issue_id !== String(issue.id))
    throw new Error('The remote issue no longer matches its saved ID')
  if (current?.github_updated_at && Date.parse(current.github_updated_at) >= Date.parse(issue.updated_at))
    return { id: current.id, change: 'skipped' }
  if (current && (current.github_sync_status === 'pending_push' || current.github_sync_status === 'error'))
    return { id: current.id, change: 'skipped', held: true }

  const body = issue.body ?? ''
  const op = operationId(body)
  if (op && !current) {
    const [pending] = await rows<{ id: number }>(
      `UPDATE cards SET github_issue_number = ?, github_issue_id = ?, github_url = ?, github_state = ?, github_updated_at = ?
       WHERE github_workspace_id = ? AND github_repo_id = ? AND github_push_id = ? AND github_issue_number IS NULL RETURNING id`,
      [issue.number, String(issue.id), issue.html_url, issue.state, issue.updated_at, conn.workspace_id, repo.github_repo_id, op],
    )
    if (pending)
      return { id: pending.id, change: 'updated' }
  }

  // Locally published cards stay in their original board until an explicit remap.
  const columns: ColumnRow[] = current && current.board_id !== destination.board.id
    ? await boardColumns(current.board_id)
    : destination.columns
  const labels = normalizeLabels(issue.labels)
  // A comment or a new title on GitHub says nothing about the column, priority or type chosen here.
  // Those change only when the state or labels behind them changed on GitHub.
  const known = current?.github_state ? normalizeLabels(safeJsonArray(current.labels_json) as GitHubIssue['labels']) : null
  const remoteColumn = pickColumnForIssue(columns, issue.state, labels)
  const localColumn = columns.find(col => Number(col.id) === Number(current?.column_id))
  const column = known && localColumn && pickColumnForIssue(columns, current!.github_state!, known).id === remoteColumn.id
    ? localColumn
    : remoteColumn
  const inferredPriority = inferPriorityFromLabels(labels)
  const inferredType = inferCardTypeFromLabels(labels)
  const priority = known && inferPriorityFromLabels(known) === inferredPriority ? current!.priority : inferredPriority
  const cardType = known && inferCardTypeFromLabels(known) === inferredType ? current!.card_type : inferredType
  const assignee = issue.assignee ?? issue.assignees?.[0]
  const login = assignee?.login ?? null
  let matchedUser: { id: number, name: string } | null = null
  if (login) {
    const [u] = await rows<{ id: number, name: string }>(
      `SELECT u.id, u.name
         FROM users u
         JOIN workspaces w ON w.id = ?
        WHERE LOWER(u.github_login) = LOWER(?)
          AND (
            (w.team_id IS NULL AND w.owner_id = u.id)
            OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = w.team_id AND tm.user_id = u.id AND tm.status = 'active')
          )
        LIMIT 1`,
      [conn.workspace_id, login],
    )
    if (u)
      matchedUser = { id: Number(u.id), name: String(u.name || login) }
  }
  let matchedSprintId: number | null = null
  if (issue.milestone?.number) {
    const [sp] = await rows<{ id: number }>(
      'SELECT id FROM sprints WHERE board_id = ? AND github_milestone_number = ? LIMIT 1',
      [column.board_id, Number(issue.milestone.number)],
    )
    if (sp)
      matchedSprintId = Number(sp.id)
  }
  const now = new Date().toISOString()
  const content = [
    issue.title.slice(0, 255), op ? body.slice(0, -marker(op).length).trimEnd() : body,
    priority, cardType, JSON.stringify(labels),
    login, login, assignee?.avatar_url || null, column.id,
    issue.state, issue.html_url,
  ] as const

  if (current) {
    // Comments also advance an issue's timestamp. Remember that revision so
    // late events stay stale without invalidating an editor or counting an edit.
    const metadata = await rows(
      `UPDATE cards SET github_updated_at = ?, github_synced_at = ?
       WHERE id = ? AND title IS ? AND description IS ? AND priority IS ? AND card_type IS ? AND labels_json IS ?
         AND github_assignee IS ? AND (assignee_user_id IS NOT NULL OR (assignee_name IS ? AND assignee_avatar IS ?))
         AND column_id IS ? AND github_state IS ? AND github_url IS ?
         AND (github_updated_at IS NULL OR julianday(github_updated_at) < julianday(?)) RETURNING id`,
      [issue.updated_at, now, current.id, ...content, issue.updated_at],
    )
    if (metadata.length)
      return { id: current.id, change: 'skipped' }

    const nextCompletedAt = resolveCompletedAt(column, current.completed_at, now, issue.closed_at || now)
    const changed = await rows(
      `UPDATE cards SET title = ?, description = ?, priority = ?, card_type = ?, labels_json = ?,
       github_assignee = ?,
       assignee_user_id = CASE WHEN assignee_user_id IS NULL AND ? IS NOT NULL THEN ? ELSE assignee_user_id END,
       assignee_name = CASE WHEN assignee_user_id IS NULL THEN COALESCE(?, ?) ELSE assignee_name END,
       assignee_avatar = CASE WHEN assignee_user_id IS NULL THEN ? ELSE assignee_avatar END,
       position = CASE WHEN column_id = ? THEN position ELSE (SELECT COALESCE(MAX(position), -1) + 1 FROM cards lane WHERE lane.board_id = ? AND lane.column_id = ?) END,
       column_id = ?, completed_at = ?, github_state = ?, github_url = ?, github_updated_at = ?, github_synced_at = ?, updated_at = ?,
       sprint_id = CASE WHEN ? IS NOT NULL THEN ? ELSE sprint_id END,
       github_sync_status = 'synced', github_sync_error = NULL, revision = revision + 1
       WHERE id = ? AND board_id = ? AND github_sync_status NOT IN ('pending_push', 'error')
         AND (github_updated_at IS NULL OR julianday(github_updated_at) < julianday(?)) RETURNING id`,
      [
        content[0], content[1], content[2], content[3], content[4], content[5],
        matchedUser?.id ?? null, matchedUser?.id ?? null,
        matchedUser?.name ?? null, content[6], content[7], column.id, column.board_id, column.id, content[8], nextCompletedAt, content[9], content[10],
        issue.updated_at, now, now,
        matchedSprintId, matchedSprintId, current.id, column.board_id, issue.updated_at,
      ],
    )
    if (changed.length && Number(current.column_id) !== Number(column.id)) {
      await compactLane(current.column_id, column.board_id)
      await compactLane(column.id, column.board_id)
    }
    return { id: current.id, change: changed.length ? 'updated' : 'skipped' }
  }

  const initialCompletedAt = resolveCompletedAt(column, null, now, issue.closed_at || now)
  const [inserted] = await rows<{ id: number }>(
    `INSERT INTO cards (title, description, priority, card_type, labels_json, github_assignee, assignee_user_id, assignee_name,
      assignee_avatar, column_id, completed_at, github_state, github_url, github_updated_at, github_synced_at, updated_at,
      board_id, sprint_id, card_key, github_workspace_id, github_repo_id, github_repo, github_issue_number, github_issue_id,
      github_is_pr, created_at, github_sync_status, position)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced',
      (SELECT COALESCE(MAX(position), -1) + 1 FROM cards WHERE board_id = ? AND column_id = ?)) RETURNING id`,
    [
      content[0], content[1], content[2], content[3], content[4], content[5],
      matchedUser?.id ?? null, matchedUser?.name ?? content[6], content[7],
      content[8], initialCompletedAt, content[9], content[10], issue.updated_at, now, now,
      column.board_id, matchedSprintId, `${repo.name.slice(0, 8).toUpperCase()}#${issue.number}`,
      conn.workspace_id, repo.github_repo_id, repo.full_name, issue.number, String(issue.id),
      issue.pull_request ? 1 : 0, issue.created_at || now, column.board_id, column.id,
    ],
  )
  if (!inserted)
    throw new Error('Could not save GitHub issue')
  return { id: inserted.id, change: 'created' }
}

/** Deletes remove text immediately. Retain only the remote ID so late polls cannot restore it. */
export async function importComment(cardId: number, comment: GitHubComment, action = 'poll'): Promise<boolean> {
  const id = String(comment.id)
  if (action === 'deleted') {
    await db.unsafe('INSERT OR IGNORE INTO github_comment_tombstones (card_id, github_comment_id) VALUES (?, ?)', [cardId, id])
    await db.unsafe('DELETE FROM card_comments WHERE card_id = ? AND github_comment_id = ?', [cardId, id])
    return true
  }
  if (!comment.body || (await rows('SELECT id FROM github_comment_tombstones WHERE card_id = ? AND github_comment_id = ?', [cardId, id])).length)
    return false

  const now = new Date().toISOString()
  const revision = comment.updated_at || comment.created_at || null
  const op = operationId(comment.body)
  if (op) {
    const linked = await rows(
      `UPDATE card_comments SET github_comment_id = ?, github_url = ?, posted_to_github = 1, github_updated_at = ?, github_push_id = NULL
       WHERE card_id = ? AND github_push_id = ? AND github_comment_id IS NULL RETURNING id`,
      [id, comment.html_url || null, revision, cardId, op],
    )
    if (linked.length)
      return true
  }
  const body = op ? comment.body.slice(0, -marker(op).length).trimEnd() : comment.body
  const changed = await rows(
    `INSERT INTO card_comments (card_id, author_name, author_avatar, body, posted_to_github, github_comment_id, github_url, created_at, updated_at, github_updated_at)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
     ON CONFLICT(card_id, github_comment_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at,
       github_updated_at = excluded.github_updated_at
     WHERE julianday(excluded.github_updated_at) > julianday(card_comments.github_updated_at)
       OR (card_comments.github_updated_at IS NULL AND (excluded.github_updated_at IS NOT NULL OR (? = 'edited' AND card_comments.body != excluded.body)))
     RETURNING id`,
    [cardId, comment.user?.login || 'github', comment.user?.avatar_url || null, body, id, comment.html_url || null,
      comment.created_at || now, now, revision, action],
  )
  return changed.length > 0
}

/** Keys are written in capitals in prose, but usually in lower case in a branch name. */
export function cardKeysOfPullRequest(pr: Record<string, any>): string[] {
  const text = `${pr.title || ''} ${pr.body || ''} ${String(pr.head?.ref || '').toUpperCase().replaceAll('_', ' ')}`
  return [...new Set(text.match(/\b[A-Z][A-Z0-9]{1,7}-\d+\b/g) ?? [])]
}

async function handlePullRequestWebhook(
  workspaceId: number,
  action: string,
  pr: Record<string, any>,
): Promise<number> {
  const merged = action === 'closed' && Boolean(pr.merged)
  const closedWithoutMerge = action === 'closed' && !pr.merged
  const convertedToDraft = action === 'converted_to_draft'
  const isDraftOpen = (action === 'opened' || action === 'reopened') && Boolean(pr.draft)
  const readyForReview = action === 'ready_for_review' || ((action === 'opened' || action === 'reopened') && !pr.draft)
  const synced = action === 'synchronize'
  if (!merged && !closedWithoutMerge && !convertedToDraft && !isDraftOpen && !readyForReview && !synced)
    return 0
  const keys = cardKeysOfPullRequest(pr)
  if (!keys.length)
    return 0
  const prNumber = Number(pr.number) || null
  const prUrl = typeof pr.html_url === 'string' && pr.html_url.trim() ? pr.html_url.trim() : null
  const prBranch = typeof pr.head?.ref === 'string' && pr.head.ref.trim() ? pr.head.ref.trim().slice(0, 180) : null
  const prState = merged ? 'merged' : closedWithoutMerge ? 'closed' : pr.draft ? 'draft' : 'open'
  let touchedCount = 0
  for (const key of keys) {
    const [card] = await rows<{ id: number, board_id: number, column_id: number, card_key: string, completed_at?: string | null }>(
      `SELECT c.id, c.board_id, c.column_id, c.card_key, c.completed_at
       FROM cards c
       JOIN boards b ON b.id = c.board_id
       WHERE b.workspace_id = ? AND UPPER(c.card_key) = ? AND c.is_archived = 0
       LIMIT 1`,
      [workspaceId, key],
    )
    if (!card)
      continue
    const cols = await boardColumns(card.board_id)
    const target = merged
      ? (cols.find(c => c.state_category === 'completed') ?? cols.find(c => c.github_state_mapping === 'closed') ?? cols.find(c => /done|closed|complete/i.test(c.name)))
      : (isDraftOpen || convertedToDraft)
          ? (cols.find(c => /progress|doing/i.test(c.name)) ?? cols.find(c => c.state_category === 'started'))
          : readyForReview
              ? (cols.find(c => /review/i.test(c.name)) ?? cols.find(c => /progress|doing/i.test(c.name)) ?? cols.find(c => c.state_category === 'started'))
              : null
    const now = new Date().toISOString()
    const moving = Boolean(target && Number(target.id) !== Number(card.column_id))
    const nextColId = moving && target ? target.id : card.column_id
    const nextCompletedAt = moving && target ? resolveCompletedAt(target, card.completed_at, now) : (card.completed_at ?? null)
    await db.unsafe(
      `UPDATE cards SET position = CASE WHEN column_id = ? THEN position ELSE (SELECT COALESCE(MAX(position), -1) + 1 FROM cards lane WHERE lane.column_id = ?) END,
       column_id = ?, github_pr_number = ?, github_pr_url = ?, github_pr_state = ?, github_branch = ?,
       completed_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?`,
      [nextColId, nextColId, nextColId, prNumber, prUrl, prState, prBranch, nextCompletedAt, now, card.id],
    )
    if (moving && target) {
      await compactLane(card.column_id)
      await compactLane(target.id)
      await db.unsafe(
        `INSERT INTO activity_logs (workspace_id, board_id, card_id, actor_name, action, summary, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          workspaceId,
          card.board_id,
          card.id,
          String(pr.user?.login || 'github'),
          'github.pr_linked',
          merged
            ? `PR #${pr.number} merged, moved ${card.card_key} to ${target.name}.`
            : (isDraftOpen || convertedToDraft)
                ? `Draft PR #${pr.number} linked, moved ${card.card_key} to ${target.name}.`
                : action === 'ready_for_review'
                  ? `PR #${pr.number} ready for review, moved ${card.card_key} to ${target.name}.`
                  : `PR #${pr.number} opened, moved ${card.card_key} to ${target.name}.`,
          JSON.stringify({ pr_number: prNumber, pr_url: prUrl, pr_state: prState, branch: prBranch, merged }),
          now,
        ],
      )
      publishWorkspaceEvent({ type: 'card.moved', workspaceId, boardId: card.board_id, cardId: card.id, actorName: String(pr.user?.login || 'github') })
    }
    else {
      publishWorkspaceEvent({ type: 'card.updated', workspaceId, boardId: card.board_id, cardId: card.id, actorName: String(pr.user?.login || 'github') })
    }
    touchedCount++
  }
  return touchedCount
}

async function handlePullRequestReviewWebhook(
  workspaceId: number,
  payload: Record<string, any>,
): Promise<number> {
  if (!['submitted', 'dismissed'].includes(payload.action) || !payload.review || !payload.pull_request)
    return 0
  const rawState = payload.action === 'dismissed' ? 'dismissed' : String(payload.review.state || '').toLowerCase()
  const reviewState = ['approved', 'changes_requested', 'dismissed'].includes(rawState) ? rawState : 'commented'
  const prNumber = Number(payload.pull_request.number) || null
  const keys = cardKeysOfPullRequest(payload.pull_request)
  const matched = prNumber
    ? await rows<{ id: number, board_id: number, card_key: string }>(
        `SELECT c.id, c.board_id, c.card_key FROM cards c JOIN boards b ON b.id = c.board_id
          WHERE b.workspace_id = ? AND c.is_archived = 0
            AND CASE WHEN c.github_pr_url IS NULL
              THEN c.github_pr_number = ? OR UPPER(c.card_key) IN (SELECT value FROM json_each(?))
              ELSE LOWER(c.github_pr_url) = LOWER(?) END`,
        [workspaceId, prNumber, JSON.stringify(keys), String(payload.pull_request.html_url || '')],
      )
    : []
  const now = new Date().toISOString()
  const reviewer = String(payload.review.user?.login || 'github')
  for (const card of matched) {
    // A comment does not take back an approval or a request for changes. A dismissal does.
    await db.unsafe(
      `UPDATE cards SET updated_at = ?, github_pr_review_state = CASE WHEN ? = 'dismissed' THEN NULL
         WHEN ? = 'commented' THEN COALESCE(github_pr_review_state, 'commented') ELSE ? END WHERE id = ?`,
      [now, reviewState, reviewState, reviewState, card.id],
    )
    await db.unsafe(
      'INSERT INTO activity_logs (workspace_id, board_id, card_id, actor_name, action, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [workspaceId, card.board_id, card.id, reviewer, 'github.pr_review', `PR #${prNumber} ${reviewState.replace('_', ' ')} by @${reviewer}`, now],
    )
    publishWorkspaceEvent({ type: 'card.updated', workspaceId, boardId: card.board_id, cardId: card.id, actorName: reviewer })
  }
  return matched.length
}

async function handleCheckWebhook(
  workspaceId: number,
  eventName: 'check_suite' | 'check_run',
  payload: Record<string, any>,
): Promise<number> {
  const obj = eventName === 'check_suite' ? payload.check_suite : payload.check_run
  if (!obj)
    return 0
  const statusStr = String(obj.status || '').toLowerCase()
  const conclusion = String(obj.conclusion || '').toLowerCase()
  const ciStatus = statusStr !== 'completed'
    ? 'pending'
    : (['success', 'neutral', 'skipped'].includes(conclusion) ? 'success' : 'failure')
  const ciUrl = typeof obj.html_url === 'string' && obj.html_url.trim() ? obj.html_url.trim() : null
  const branch = String(obj.head_branch || obj.check_suite?.head_branch || '').trim()
  const prNums: number[] = Array.isArray(obj.pull_requests)
    ? obj.pull_requests.map((p: any) => Number(p?.number)).filter((n: number) => Number.isFinite(n) && n > 0)
    : []
  if (!branch && prNums.length === 0)
    return 0
  const matched = await rows<{ id: number, board_id: number }>(
    `SELECT c.id, c.board_id FROM cards c JOIN boards b ON b.id = c.board_id
      WHERE b.workspace_id = ? AND c.is_archived = 0
        AND ((? != '' AND c.github_branch = ?) OR c.github_pr_number IN (SELECT value FROM json_each(?)))
        AND (c.github_pr_url IS NULL OR instr(LOWER(c.github_pr_url), LOWER(?)) > 0)`,
    [workspaceId, branch, branch, JSON.stringify(prNums), `/${String(payload.repository?.full_name || '')}/pull/`],
  )
  const now = new Date().toISOString()
  for (const card of matched) {
    await db.unsafe('UPDATE cards SET github_ci_status = ?, github_ci_url = COALESCE(?, github_ci_url), updated_at = ? WHERE id = ?', [ciStatus, ciUrl, now, card.id])
    publishWorkspaceEvent({ type: 'card.updated', workspaceId, boardId: card.board_id, cardId: card.id, actorName: 'github' })
  }
  return matched.length
}

/** HTTP callers pass the verified connection IDs. An empty set never matches. */
export async function processGitHubWebhook(
  eventName: string,
  payload: Record<string, any>,
  connectionIds?: number[],
): Promise<{ handled: boolean, summary: string }> {
  const repoId = payload.repository?.id
  const name = String(payload.repository?.full_name ?? '').trim()
  if (!name && !repoId)
    return { handled: false, summary: 'Ignored unsupported GitHub event' }

  if (eventName === 'pull_request' && payload.pull_request) {
    const repos = await rows<{ id: number, connection_id: number }>(
      `SELECT id, connection_id FROM github_repos WHERE sync_enabled = 1 AND is_archived = 0
       AND ${repoId ? 'github_repo_id = ?' : 'full_name = ? COLLATE NOCASE'}`,
      [repoId ? String(repoId) : name],
    )
    let transitioned = 0
    for (const row of repos) {
      if (connectionIds && !connectionIds.includes(row.connection_id))
        continue
      await withRepository(row.connection_id, row.id, job => job.lease.commit(async () => {
        if (!job.repo.sync_enabled)
          return
        transitioned += await handlePullRequestWebhook(job.conn.workspace_id, String(payload.action || ''), payload.pull_request)
      }))
    }
    return { handled: transitioned > 0, summary: `Processed pull_request (${transitioned} issue transition(s)).` }
  }

  if (eventName === 'pull_request_review' && payload.review && payload.pull_request) {
    const repos = await rows<{ id: number, connection_id: number }>(
      `SELECT id, connection_id FROM github_repos WHERE sync_enabled = 1 AND is_archived = 0
       AND ${repoId ? 'github_repo_id = ?' : 'full_name = ? COLLATE NOCASE'}`,
      [repoId ? String(repoId) : name],
    )
    let updated = 0
    for (const row of repos) {
      if (connectionIds && !connectionIds.includes(row.connection_id))
        continue
      await withRepository(row.connection_id, row.id, job => job.lease.commit(async () => {
        if (!job.repo.sync_enabled)
          return
        updated += await handlePullRequestReviewWebhook(job.conn.workspace_id, payload)
      }))
    }
    return { handled: updated > 0, summary: `Processed pull_request_review (${updated} card(s) updated).` }
  }

  if ((eventName === 'check_suite' || eventName === 'check_run')) {
    const repos = await rows<{ id: number, connection_id: number }>(
      `SELECT id, connection_id FROM github_repos WHERE sync_enabled = 1 AND is_archived = 0
       AND ${repoId ? 'github_repo_id = ?' : 'full_name = ? COLLATE NOCASE'}`,
      [repoId ? String(repoId) : name],
    )
    let updated = 0
    for (const row of repos) {
      if (connectionIds && !connectionIds.includes(row.connection_id))
        continue
      await withRepository(row.connection_id, row.id, job => job.lease.commit(async () => {
        if (!job.repo.sync_enabled)
          return
        updated += await handleCheckWebhook(job.conn.workspace_id, eventName, payload)
      }))
    }
    return { handled: updated > 0, summary: `Processed ${eventName} (${updated} card(s) updated).` }
  }

  const issue = payload.issue as GitHubIssue
  const comment = payload.comment as GitHubComment
  const issueDeletedOrTransferred = eventName === 'issues' && ['deleted', 'transferred'].includes(payload.action)
  const issueEvent = eventName === 'issues' && !issueDeletedOrTransferred
  const commentEvent = eventName === 'issue_comment' && comment?.id && ['created', 'edited', 'deleted'].includes(payload.action)
  if (!issue?.number || (!issueEvent && !issueDeletedOrTransferred && !commentEvent))
    return { handled: false, summary: 'Ignored unsupported GitHub event' }

  const repos = await rows<{ id: number, connection_id: number }>(
    `SELECT id, connection_id FROM github_repos WHERE sync_enabled = 1 AND is_archived = 0
     AND ${repoId ? 'github_repo_id = ?' : 'full_name = ? COLLATE NOCASE'}`,
    [repoId ? String(repoId) : name],
  )
  let handled = 0
  for (const row of repos) {
    if (connectionIds && !connectionIds.includes(row.connection_id))
      continue
    await withRepository(row.connection_id, row.id, job => job.lease.commit(async () => {
      if (!job.repo.sync_enabled || (issue.pull_request && !job.conn.sync_prs))
        return
      if (issueDeletedOrTransferred) {
        const card = await findCard(job, issue.number)
        if (!card)
          return
        const now = new Date().toISOString()
        if (payload.action === 'deleted') {
          await db.unsafe(
            "UPDATE cards SET is_archived = 1, github_state = 'closed', github_sync_status = 'local', revision = revision + 1, updated_at = ? WHERE id = ?",
            [now, card.id],
          )
          await compactLane(card.column_id, card.board_id)
          await db.unsafe(
            'INSERT INTO activity_logs (workspace_id, board_id, card_id, actor_name, action, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [job.conn.workspace_id, card.board_id, card.id, String(payload.sender?.login || 'github'), 'github.issue_deleted', `Archived after GitHub issue #${issue.number} was deleted`, now],
          )
        }
        else {
          const newIssue = payload.changes?.new_issue
          const newRepo = payload.changes?.new_repository
          if (newIssue?.number && newRepo?.full_name) {
            await db.unsafe(
              'UPDATE cards SET github_repo = ?, github_repo_id = ?, github_issue_number = ?, github_issue_id = ?, github_url = ?, revision = revision + 1, updated_at = ? WHERE id = ?',
              [String(newRepo.full_name), String(newRepo.id || ''), Number(newIssue.number), String(newIssue.id || ''), String(newIssue.html_url || ''), now, card.id],
            )
          }
          else {
            await db.unsafe(
              "UPDATE cards SET github_sync_status = 'local', github_sync_error = 'Issue was transferred on GitHub', revision = revision + 1, updated_at = ? WHERE id = ?",
              [now, card.id],
            )
          }
        }
        publishWorkspaceEvent({ type: 'card.updated', workspaceId: job.conn.workspace_id, boardId: card.board_id, cardId: card.id, actorName: String(payload.sender?.login || 'github') })
      }
      else if (issueEvent) {
        const destination = await ensureBoardForRepo(job.conn.workspace_id, job.repo)
        const imported = await importIssue(job, destination, issue)
        if (imported.change !== 'skipped') {
          publishWorkspaceEvent({
            type: imported.change === 'created' ? 'card.created' : 'card.updated',
            workspaceId: job.conn.workspace_id,
            boardId: destination.board.id,
            cardId: imported.id,
            actorName: String(payload.sender?.login || 'github'),
          })
        }
      }
      else {
        const card = await findCard(job, issue.number)
        if (!card)
          return
        const changed = await importComment(card.id, comment, payload.action)
        if (changed) {
          publishWorkspaceEvent({
            type: payload.action === 'deleted' ? 'comment.deleted' : payload.action === 'edited' ? 'comment.updated' : 'comment.created',
            workspaceId: job.conn.workspace_id,
            boardId: card.board_id,
            cardId: card.id,
            actorName: String(comment.user?.login || 'github'),
          })
        }
      }
      handled++
    }))
  }
  return { handled: handled > 0, summary: `Processed ${eventName} for ${handled} connection(s).` }
}
