import type { CardIdentity } from '../../../resources/shared/contracts'
import { db } from '@stacksjs/database/runtime'
import { recordActivity } from '../../Support/access'
import { decryptSecret } from '../../Support/crypto'
import { boardColumns, normalizeLabels } from './boards'
import { createGitHubComment, createGitHubIssue, type FetchLike, type GitHubIssue, GitHubRequestError, listIssueComments, listRepoIssues, syncGitHubMilestone, updateGitHubComment, updateGitHubIssue } from './client'
import { marker } from './inbound'
import { message, type RepositoryJob, rows, withRepository } from './repository'

interface Card extends CardIdentity {
  revision: number
  workspace_id: number
  board_github_repo: string | null
  description: string | null
  labels_json: string
  column_color?: string | null
  github_state_mapping: string
  github_label_mapping: string | null
  github_workspace_id: number | null
  github_repo_id: string | null
  github_repo: string | null
  github_issue_number: number | null
  github_push_id?: string | null
  github_push_started_at?: string | null
  github_sync_status: string
  github_state: string | null
  github_assignee?: string | null
  assignee_name?: string | null
  assignee_user_id?: number | null
  sprint_id?: number | null
  sprint_milestone_number?: number | null
  assignee_github_login?: string | null
}

interface Comment {
  id: number
  card_id: number
  body: string
  posted_to_github: number
  github_comment_id: string | null
  github_push_id?: string | null
}

async function cardForPush(id: number): Promise<Card> {
  const [card] = await rows<Card>(
    `SELECT c.*, b.workspace_id, b.github_repo_full_name AS board_github_repo,
            col.color AS column_color, col.github_state_mapping, col.github_label_mapping,
            sp.github_milestone_number AS sprint_milestone_number,
            u.github_login AS assignee_github_login
       FROM cards c JOIN boards b ON b.id = c.board_id
       JOIN board_columns col ON col.id = c.column_id AND col.board_id = b.id
       LEFT JOIN sprints sp ON sp.id = c.sprint_id
       LEFT JOIN users u ON u.id = c.assignee_user_id
      WHERE c.id = ? AND b.is_archived = 0 AND c.is_archived = 0`,
    [id],
  )
  if (!card)
    throw new Error('Card or board column not found')
  return card
}

function validateTarget(card: Card, target?: string | null): string {
  if (card.github_issue_number || card.github_push_id) {
    if (card.github_workspace_id !== card.workspace_id || !card.github_repo_id || !card.github_repo)
      throw new Error('Review the repository link before pushing this card')
    if (target && target.toLowerCase() !== card.github_repo.toLowerCase())
      throw new Error('This card is linked to another repository. Transfer or copy it explicitly.')
    return card.github_repo
  }
  const name = target || card.board_github_repo
  if (!name)
    throw new Error('Select a GitHub repository to post this card to')
  return name
}

async function withCard<T>(id: number, target: string | null | undefined, work: (job: RepositoryJob, card: Card) => Promise<T>): Promise<T> {
  const initial = await cardForPush(id)
  const name = validateTarget(initial, target)
  const [repo] = await rows<{ connection_id: number, id: number }>(
    `SELECT r.connection_id, r.id FROM github_repos r JOIN github_connections c ON c.id = r.connection_id
     WHERE c.workspace_id = ? AND r.full_name = ? COLLATE NOCASE AND r.sync_enabled = 1 AND r.is_archived = 0`,
    [initial.workspace_id, name],
  )
  if (!repo)
    throw new Error('Discover and enable the target repository before pushing to GitHub')

  return withRepository(repo.connection_id, repo.id, async (job) => {
    const card = await cardForPush(id)
    if (!job.repo.sync_enabled || job.conn.workspace_id !== card.workspace_id
      || validateTarget(card, target).toLowerCase() !== job.repo.full_name.toLowerCase()
      || (card.github_repo_id && card.github_repo_id !== job.repo.github_repo_id))
      throw new Error('The card no longer matches this repository')
    return work(job, card)
  })
}

function publicCard(card: Card): Card {
  delete card.github_push_id
  delete card.github_push_started_at
  return card
}

function operationBody(body: string, id: string): string {
  return `${body}\n\n${marker(id)}`
}

export class PublishConflict extends Error {
  constructor() {
    super('The card changed before publishing. Review the latest version and try again.')
  }
}

export async function pushCardToGitHub(
  cardId: number,
  options: { expectedRevision?: number, targetRepo?: string | null, fetcher?: FetchLike, actorName?: string } = {},
): Promise<{ card: Card, action: 'created' | 'updated' }> {
  return withCard(cardId, options.targetRepo, async ({ conn, repo, lease }, card) => {
    // A later edit can opt out of publishing while this request waits for the lease.
    if (options.expectedRevision != null && options.expectedRevision !== card.revision)
      throw new PublishConflict()
    const token = decryptSecret(conn.access_token)
    if (!token)
      throw new Error('Could not open the stored GitHub token. Check APP_KEY.')
    const workflow = new Set((await boardColumns(card.board_id)).map(col => col.github_label_mapping?.toLowerCase()))
    const labels = normalizeLabels(JSON.parse(card.labels_json || '[]')).filter(label => !workflow.has(label.name.toLowerCase()))
    if (card.github_label_mapping)
      labels.push({ name: card.github_label_mapping, color: card.column_color || '#64748b' })
    const milestone = card.sprint_milestone_number != null ? Number(card.sprint_milestone_number) : undefined
    // Clear the assignee on GitHub only when nobody is assigned here. Someone without a GitHub login is not nobody.
    const unassigned = !card.assignee_user_id && !card.assignee_name && Boolean(card.github_assignee)
    const assignees = card.assignee_github_login ? [String(card.assignee_github_login).trim()] : unassigned ? [] : undefined
    const payload = {
      title: card.title,
      body: card.description || '',
      labels: labels.map(label => label.name),
      ...(assignees ? { assignees } : {}),
      ...(milestone !== undefined ? { milestone } : {}),
    }
    const state = card.github_state_mapping === 'open' || card.github_state_mapping === 'closed' ? card.github_state_mapping : undefined
    const creating = !card.github_issue_number
    const operation = card.github_push_id || crypto.randomUUID()
    const now = new Date().toISOString()
    let number = card.github_issue_number

    try {
      let issue: GitHubIssue | undefined
      if (creating) {
        if (card.github_push_id) {
          const remote = await listRepoIssues(token, repo.full_name, { fetcher: options.fetcher })
          issue = remote.issues.find(i => i.body?.endsWith(marker(operation)) && !i.pull_request)
          if (!issue)
            throw new Error('The previous GitHub request has an unknown outcome. Check GitHub before retrying.')
        }
        else {
          const claimed = await lease.commit(() => rows(
            `UPDATE cards SET github_push_id = ?, github_push_started_at = ?, github_sync_status = 'pending_push',
              github_workspace_id = ?, github_repo_id = ?, github_repo = ?
             WHERE id = ? AND revision = ? AND github_push_id IS NULL AND github_issue_number IS NULL
               AND EXISTS (SELECT 1 FROM boards b WHERE b.id = cards.board_id AND b.workspace_id = ? AND b.is_archived = 0)
             RETURNING id`,
            [operation, now, conn.workspace_id, repo.github_repo_id, repo.full_name, card.id, card.revision, conn.workspace_id],
          ))
          if (!claimed.length)
            throw new PublishConflict()
          issue = await createGitHubIssue(token, repo.full_name,
            { ...payload, body: operationBody(payload.body, operation) }, options.fetcher)
        }
        number = issue.number
        // Keep the link even if the follow-up state transition fails.
        const created = issue
        await lease.commit(async () => {
          await db.unsafe(
            `UPDATE cards SET github_issue_number = ?, github_issue_id = ?, github_url = ?, github_state = ?,
             github_updated_at = ?, github_push_id = NULL, github_push_started_at = NULL WHERE id = ? AND github_push_id = ?`,
            [created.number, String(created.id), created.html_url, created.state, created.updated_at || now, card.id, operation],
          )
        })
      }

      if (!number)
        throw new Error('Could not resolve GitHub issue')
      if (!issue || card.github_push_id || (state && state !== issue.state))
        issue = await updateGitHubIssue(token, repo.full_name, number, { ...payload, state }, options.fetcher)
      const remote = issue
      return await lease.commit(async () => {
        await db.unsafe(
          `UPDATE cards SET github_state = ?, github_url = ?, github_updated_at = ?, github_synced_at = ?,
           labels_json = CASE WHEN revision = ? THEN ? ELSE labels_json END,
           github_sync_status = CASE WHEN revision = ? THEN 'synced' ELSE 'pending_push' END,
           github_assignee = CASE WHEN ? = 1 THEN ? ELSE github_assignee END,
           github_sync_error = NULL, github_push_id = NULL, github_push_started_at = NULL, updated_at = ? WHERE id = ?`,
          [remote.state, remote.html_url, remote.updated_at || now, now, card.revision, JSON.stringify(labels), card.revision,
            assignees ? 1 : 0, remote.assignee?.login ?? assignees?.[0] ?? null, now, card.id],
        )
        if (creating) {
          await recordActivity({
            workspaceId: conn.workspace_id,
            boardId: card.board_id,
            cardId: card.id,
            actorName: options.actorName || `@${conn.account_login}`,
            action: 'github.issue_created',
            summary: `Posted ${card.card_key} to GitHub as ${repo.full_name}#${number}.`,
          })
        }
        return { card: publicCard(await cardForPush(card.id)), action: creating ? 'created' : 'updated' }
      })
    }
    catch (err) {
      await lease.commit(async () => {
        if (!number && err instanceof GitHubRequestError && err.rejected && !card.github_push_id) {
          await db.unsafe(
            `UPDATE cards SET github_push_id = NULL, github_push_started_at = NULL, github_workspace_id = NULL,
             github_repo_id = NULL, github_repo = NULL WHERE id = ? AND github_push_id = ?`,
            [card.id, operation],
          )
        }
        await db.unsafe(
          `UPDATE cards SET github_sync_status = 'error', github_sync_error = ?, updated_at = ?
           WHERE id = ? AND revision = ? AND (github_push_id IS NULL OR github_push_id = ?)`,
          [message(err).slice(0, 500), now, card.id, card.revision, operation],
        )
      })
      throw err
    }
  })
}

async function readComment(id: number): Promise<Comment> {
  const [row] = await rows<Comment>('SELECT * FROM card_comments WHERE id = ?', [id])
  if (!row)
    throw new Error('Comment not found')
  return row
}

export async function pushCommentToGitHub(commentId: number, options: { fetcher?: FetchLike } = {}): Promise<Comment> {
  const initial = await readComment(commentId)
  const result = await withCard(initial.card_id, null, async ({ conn, repo, lease }, card) => {
    const row = await readComment(commentId)
    if (row.posted_to_github || row.github_comment_id)
      return row
    if (!card.github_issue_number)
      throw new Error('Card is not linked to a GitHub issue')
    const token = decryptSecret(conn.access_token)
    if (!token)
      throw new Error('Could not open the stored GitHub token. Check APP_KEY.')
    const operation = row.github_push_id || crypto.randomUUID()
    let remote
    if (row.github_push_id) {
      const comments = await listIssueComments(token, repo.full_name, card.github_issue_number, options.fetcher)
      remote = comments.find(c => c.body.endsWith(marker(operation)))
      if (!remote)
        throw new Error('The previous comment request has an unknown outcome. Check GitHub before retrying.')
    }
    else {
      await lease.commit(async () => {
        await db.unsafe('UPDATE card_comments SET github_push_id = ? WHERE id = ?', [operation, commentId])
      })
      try {
        remote = await createGitHubComment(token, repo.full_name, card.github_issue_number, operationBody(row.body, operation), options.fetcher)
      }
      catch (err) {
        if (err instanceof GitHubRequestError && err.rejected) {
          await lease.commit(async () => {
            await db.unsafe('UPDATE card_comments SET github_push_id = NULL WHERE id = ? AND github_push_id = ?', [commentId, operation])
          })
        }
        throw err
      }
    }
    const sent = remote
    return lease.commit(async () => {
      await db.unsafe(
        `UPDATE card_comments SET posted_to_github = 1, github_comment_id = ?, github_url = ?, github_updated_at = ?,
          github_push_id = NULL, updated_at = ? WHERE id = ? AND github_push_id = ?`,
        [String(sent.id), sent.html_url, sent.updated_at || null, new Date().toISOString(), commentId, operation],
      )
      return readComment(commentId)
    })
  })
  delete result.github_push_id
  return result
}

export async function pushCommentEditToGitHub(commentId: number, options: { fetcher?: FetchLike } = {}): Promise<Comment> {
  const initial = await readComment(commentId)
  if (!initial.posted_to_github || !initial.github_comment_id)
    return initial
  const result = await withCard(initial.card_id, null, async ({ conn, repo, lease }) => {
    const row = await readComment(commentId)
    if (!row.github_comment_id)
      return row
    const token = decryptSecret(conn.access_token)
    if (!token)
      throw new Error('Could not open the stored GitHub token. Check APP_KEY.')
    const remote = await updateGitHubComment(token, repo.full_name, row.github_comment_id, row.body, options.fetcher)
    return lease.commit(async () => {
      await db.unsafe(
        'UPDATE card_comments SET github_updated_at = ?, updated_at = ? WHERE id = ?',
        [remote.updated_at || new Date().toISOString(), new Date().toISOString(), commentId],
      )
      return readComment(commentId)
    })
  })
  delete result.github_push_id
  return result
}

export async function syncSprintToGitHubMilestone(
  sprintId: number,
  options: { fetcher?: FetchLike } = {},
): Promise<{ sprint: any, milestone: { number: number, title: string, state: string } }> {
  const [sprint] = await rows<any>(
    `SELECT s.*, b.workspace_id, b.github_repo_full_name
       FROM sprints s JOIN boards b ON b.id = s.board_id
      WHERE s.id = ? AND b.is_archived = 0 LIMIT 1`,
    [sprintId],
  )
  if (!sprint)
    throw new Error('Cycle not found')
  if (!sprint.github_repo_full_name)
    throw new Error('Link this project to a GitHub repository before syncing cycles as milestones.')
  const [repoRow] = await rows<{ connection_id: number, id: number }>(
    `SELECT r.connection_id, r.id FROM github_repos r JOIN github_connections c ON c.id = r.connection_id
      WHERE c.workspace_id = ? AND r.full_name = ? COLLATE NOCASE AND r.sync_enabled = 1 AND r.is_archived = 0 LIMIT 1`,
    [sprint.workspace_id, sprint.github_repo_full_name],
  )
  if (!repoRow)
    throw new Error('Enable GitHub sync for this repository before syncing milestones.')
  return withRepository(repoRow.connection_id, repoRow.id, async ({ conn, repo, lease }) => {
    const token = decryptSecret(conn.access_token)
    if (!token)
      throw new Error('Could not open the stored GitHub token. Check APP_KEY.')
    const milestone = await syncGitHubMilestone(
      token,
      repo.full_name,
      {
        number: sprint.github_milestone_number ? Number(sprint.github_milestone_number) : null,
        title: sprint.name,
        description: sprint.goal || null,
        due_on: sprint.end_date || null,
        state: sprint.status === 'completed' ? 'closed' : 'open',
      },
      options.fetcher,
    )
    const updated = await lease.commit(async () => {
      const [row] = await rows<any>(
        'UPDATE sprints SET github_milestone_number = ?, updated_at = ? WHERE id = ? RETURNING *',
        [milestone.number, new Date().toISOString(), sprint.id],
      )
      return row
    })
    return { sprint: updated, milestone }
  })
}
