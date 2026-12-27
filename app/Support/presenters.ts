import type { CardIdentity } from '../../resources/shared/contracts'
import { cardStats } from './cards'

// What a stored row looks like in an API response. Sync bookkeeping stays private.
export function safeJsonArray(value: unknown): any[] {
  if (!value || value === '[]')
    return []
  if (Array.isArray(value))
    return value
  if (typeof value !== 'string')
    return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  }
  catch {
    return []
  }
}

export function publicRepo(row: object) {
  const repo: Record<string, unknown> = { ...row }
  delete repo.sync_lock
  delete repo.sync_lock_at
  return repo
}

export function publicComment(row: object, reactions?: Array<{ emoji: string, count: number, reacted: boolean }>) {
  const comment: Record<string, unknown> = { ...row }
  delete comment.github_push_id
  comment.posted_to_github = Boolean(comment.posted_to_github)
  if (reactions)
    comment.reactions = reactions
  return comment
}

export function formatCard(
  row: any,
  checklistStats?: { total: number, done: number },
  commentCount = 0,
  options: { compact?: boolean, subIssues?: { total: number, done: number }, blockedByCount?: number } = {},
) {
  const card: CardIdentity & Record<string, any> = { ...row }
  if ('github_push_id' in card)
    delete card.github_push_id
  if ('github_push_started_at' in card)
    delete card.github_push_started_at
  const rawLabels = card.labels_json
  if ('labels_json' in card)
    delete card.labels_json
  if (options.compact) {
    const desc = card.description
    card.description = typeof desc === 'string'
      ? (desc.length <= 240 ? desc : desc.slice(0, 240))
      : String(desc ?? '').slice(0, 240)
  }
  card.labels = safeJsonArray(rawLabels)
  card.is_archived = Boolean(row.is_archived)
  card.github_is_pr = Boolean(row.github_is_pr)
  card.checklist_total = checklistStats?.total ?? 0
  card.checklist_done = checklistStats?.done ?? 0
  card.comment_count = commentCount
  card.sub_issue_total = options.subIssues?.total ?? 0
  card.sub_issue_done = options.subIssues?.done ?? 0
  card.blocked_by_count = options.blockedByCount ?? 0
  return card
}

export async function formatUpdatedCard(card: CardIdentity) {
  const counts = await cardStats(card.id)
  return formatCard(card, counts, counts?.comments)
}
