import type { CardIdentity } from '../../resources/shared/contracts'
import { cardStats } from './cards'

// What a stored row looks like in an API response. Sync bookkeeping stays private.
export function safeJsonArray(value: unknown): any[] {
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
  return { ...comment, posted_to_github: Boolean(comment.posted_to_github), ...(reactions ? { reactions } : {}) }
}

export function formatCard(
  row: any,
  checklistStats?: { total: number, done: number },
  commentCount = 0,
  options: { compact?: boolean, subIssues?: { total: number, done: number }, blockedByCount?: number } = {},
) {
  const labels = safeJsonArray(row.labels_json)
  const card: CardIdentity & Record<string, any> = { ...row }
  delete card.github_push_id
  delete card.github_push_started_at
  delete card.labels_json
  if (options.compact)
    card.description = String(card.description ?? '').slice(0, 240)
  return {
    ...card,
    labels,
    is_archived: Boolean(row.is_archived),
    github_is_pr: Boolean(row.github_is_pr),
    checklist_total: checklistStats?.total ?? 0,
    checklist_done: checklistStats?.done ?? 0,
    comment_count: commentCount,
    sub_issue_total: options.subIssues?.total ?? 0,
    sub_issue_done: options.subIssues?.done ?? 0,
    blocked_by_count: options.blockedByCount ?? 0,
  }
}

export async function formatUpdatedCard(card: CardIdentity) {
  const counts = await cardStats(card.id)
  return formatCard(card, counts, counts?.comments)
}
