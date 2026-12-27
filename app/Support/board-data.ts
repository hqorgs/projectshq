import { db } from '@stacksjs/database'
import { inferStateCategory } from './access'
import { rows } from './cards'
import { formatCard } from './presenters'

const RELATION_INVERSE: Record<string, string> = {
  blocks: 'blocked_by',
  blocked_by: 'blocks',
  relates_to: 'relates_to',
  duplicate_of: 'duplicated_by',
}

export function pageOptions(request: any) {
  const params = new URL(request.url, 'http://localhost').searchParams
  const compact = ['true', '1'].includes(params.get('compact') || '')
  const archived = ['true', '1'].includes(params.get('archived') || '')
  const includeMeta = params.get('meta') !== '0'
  const rawLimit = Number(params.get('limit'))
  const limit = params.has('limit') ? Math.max(1, Math.min(2000, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 50)) : -1
  const rawOffset = Number(params.get('offset'))
  const offset = Math.max(0, Number.isFinite(rawOffset) ? Math.trunc(rawOffset) : 0)
  return { compact, archived, includeMeta, limit, offset }
}

export async function hydrateCommentReactions(commentIds: number[], userId: number): Promise<Map<number, Array<{ emoji: string, count: number, reacted: boolean }>>> {
  const map = new Map<number, Array<{ emoji: string, count: number, reacted: boolean }>>()
  if (!commentIds.length)
    return map
  const placeholders = commentIds.map(() => '?').join(',')
  const reactionRows = await rows<{ comment_id: number, user_id: number, emoji: string }>(
    `SELECT comment_id, user_id, emoji FROM card_comment_reactions WHERE comment_id IN (${placeholders}) ORDER BY id ASC`,
    commentIds,
  )
  const grouped = new Map<number, Map<string, { count: number, reacted: boolean }>>()
  for (const r of reactionRows) {
    let byEmoji = grouped.get(r.comment_id)
    if (!byEmoji) {
      byEmoji = new Map()
      grouped.set(r.comment_id, byEmoji)
    }
    const cur = byEmoji.get(r.emoji) ?? { count: 0, reacted: false }
    cur.count++
    if (Number(r.user_id) === Number(userId))
      cur.reacted = true
    byEmoji.set(r.emoji, cur)
  }
  for (const [cid, byEmoji] of grouped)
    map.set(cid, [...byEmoji.entries()].map(([emoji, info]) => ({ emoji, count: info.count, reacted: info.reacted })))
  return map
}

export async function hydrateCardRelations(cardId: number) {
  const [outgoing, incoming] = await Promise.all([
    rows<any>(
      `SELECT r.id, r.relation_type, c.id AS card_id, c.board_id, c.card_key, c.title, c.priority, c.column_id
       FROM card_relations r
       JOIN cards c ON c.id = r.target_card_id AND c.is_archived = 0
       WHERE r.source_card_id = ?
       ORDER BY r.id ASC`,
      [cardId],
    ),
    rows<any>(
      `SELECT r.id, r.relation_type, c.id AS card_id, c.board_id, c.card_key, c.title, c.priority, c.column_id
       FROM card_relations r
       JOIN cards c ON c.id = r.source_card_id AND c.is_archived = 0
       WHERE r.target_card_id = ?
       ORDER BY r.id ASC`,
      [cardId],
    ),
  ])
  return [
    ...outgoing.map(r => ({ ...r, direction: 'outgoing' as const })),
    ...incoming.map(r => ({ ...r, relation_type: RELATION_INVERSE[r.relation_type] ?? r.relation_type, direction: 'incoming' as const })),
  ]
}

export async function hydrateCardCounts(cardIds: number[]) {
  const checklistMap = new Map<number, { total: number, done: number }>()
  const commentMap = new Map<number, number>()
  const subIssueMap = new Map<number, { total: number, done: number }>()
  const blockedByMap = new Map<number, number>()
  if (!cardIds.length)
    return { checklistMap, commentMap, subIssueMap, blockedByMap }
  const pageIds = JSON.stringify(cardIds)
  const [checkRows, commentRows, subRows, blockedRows] = await Promise.all([
    rows<{ card_id: number, total: number, done: number }>(
      `SELECT card_id, COUNT(*) AS total, SUM(is_completed = 1) AS done FROM card_checklists
       WHERE card_id IN (SELECT value FROM json_each(?)) GROUP BY card_id`, [pageIds]),
    rows<{ card_id: number, n: number }>(
      `SELECT card_id, COUNT(*) AS n FROM card_comments
       WHERE card_id IN (SELECT value FROM json_each(?)) GROUP BY card_id`, [pageIds]),
    rows<{ parent_card_id: number, total: number, done: number }>(
      `SELECT c.parent_card_id, COUNT(*) AS total,
              SUM(CASE WHEN col.state_category IN ('completed', 'canceled') OR (col.state_category IS NULL AND col.github_state_mapping = 'closed') THEN 1 ELSE 0 END) AS done
         FROM cards c
         JOIN board_columns col ON col.id = c.column_id
        WHERE c.is_archived = 0 AND c.parent_card_id IN (SELECT value FROM json_each(?))
        GROUP BY c.parent_card_id`, [pageIds]),
    rows<{ card_id: number, n: number }>(
      `SELECT r.target_card_id AS card_id, COUNT(*) AS n
         FROM card_relations r
         JOIN cards src ON src.id = r.source_card_id AND src.is_archived = 0
         JOIN board_columns col ON col.id = src.column_id
        WHERE r.relation_type = 'blocks'
          AND r.target_card_id IN (SELECT value FROM json_each(?))
          AND NOT (col.state_category IN ('completed', 'canceled') OR (col.state_category IS NULL AND col.github_state_mapping = 'closed'))
        GROUP BY r.target_card_id`, [pageIds]),
  ])
  for (const r of (checkRows ?? []))
    checklistMap.set(Number(r.card_id), { total: Number(r.total || 0), done: Number(r.done || 0) })
  for (const r of (commentRows ?? []))
    commentMap.set(Number(r.card_id), Number(r.n || 0))
  for (const r of (subRows ?? []))
    subIssueMap.set(Number(r.parent_card_id), { total: Number(r.total || 0), done: Number(r.done || 0) })
  for (const r of (blockedRows ?? []))
    blockedByMap.set(Number(r.card_id), Number(r.n || 0))
  return { checklistMap, commentMap, subIssueMap, blockedByMap }
}

export async function hydrateBoardData(boardId: number, options: ReturnType<typeof pageOptions>) {
  const archivedFlag = options.archived ? 1 : 0
  const [rawColumns, rawCards, sprints, totals] = await Promise.all([
    options.includeMeta
      ? (db.unsafe(
          'SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC, id ASC',
          [boardId],
        ) as unknown as Promise<any[]>)
      : Promise.resolve([]),
    db.unsafe(
      options.compact
        ? `SELECT id, board_id, column_id, sprint_id, parent_card_id, card_key, title, substr(description,1,240) AS description,
            priority, card_type, position, story_points, due_date, completed_at, assignee_name, assignee_avatar, assignee_user_id,
            labels_json, cover_color, is_archived, github_repo, github_issue_number, github_url, github_state, github_is_pr,
            github_pr_number, github_pr_url, github_pr_state, github_branch,
            github_assignee, github_sync_status, github_sync_error, github_synced_at, revision, created_at, updated_at
            FROM cards WHERE board_id = ? AND is_archived = ? ORDER BY position, id DESC LIMIT ? OFFSET ?`
        : 'SELECT * FROM cards WHERE board_id = ? AND is_archived = ? ORDER BY position, id DESC LIMIT ? OFFSET ?',
      [boardId, archivedFlag, options.limit < 0 ? -1 : options.limit + 1, options.offset],
    ) as unknown as Promise<any[]>,
    options.includeMeta
      ? (db.unsafe(
          'SELECT * FROM sprints WHERE board_id = ? ORDER BY CASE status WHEN \'active\' THEN 0 WHEN \'planned\' THEN 1 ELSE 2 END, id DESC',
          [boardId],
        ) as unknown as Promise<any[]>)
      : Promise.resolve([]),
    // The first page says how many cards there are, so the rest can be read side by side.
    options.limit > 0 && options.offset === 0
      ? rows<{ n: number }>('SELECT COUNT(*) AS n FROM cards WHERE board_id = ? AND is_archived = ?', [boardId, archivedFlag])
      : null,
  ])

  const hasMore = options.limit > 0 && rawCards.length > options.limit
  if (hasMore)
    rawCards.pop()
  const { checklistMap, commentMap, subIssueMap, blockedByMap } = await hydrateCardCounts(rawCards.map(c => Number(c.id)))
  const columns = (rawColumns ?? []).map(col => ({
    ...col,
    state_category: inferStateCategory(col.name, col.github_state_mapping, col.state_category),
  }))
  const cards = (rawCards ?? []).map(c => formatCard(c, checklistMap.get(Number(c.id)), commentMap.get(Number(c.id)) ?? 0, {
    compact: options.compact,
    subIssues: subIssueMap.get(Number(c.id)),
    blockedByCount: blockedByMap.get(Number(c.id)) ?? 0,
  }))
  return {
    columns,
    cards,
    sprints: sprints ?? [],
    nextOffset: hasMore ? options.offset + options.limit : null,
    ...(totals ? { total: Number(totals[0]?.n || 0) } : {}),
  }
}

export async function hasParentCycle(cardId: number, candidateParentId: number): Promise<boolean> {
  const ancestors = await rows<{ id: number, depth: number }>(
    `WITH RECURSIVE chain(id, depth) AS (
       SELECT parent_card_id, 1 FROM cards WHERE id = ? AND parent_card_id IS NOT NULL
       UNION ALL
       SELECT c.parent_card_id, chain.depth + 1
         FROM cards c JOIN chain ON c.id = chain.id
        WHERE c.parent_card_id IS NOT NULL AND chain.depth < 10
     ) SELECT id, depth FROM chain`,
    [candidateParentId],
  )
  return ancestors.some(a => Number(a.id) === Number(cardId)) || ancestors.some(a => Number(a.depth) >= 10)
}

export async function deleteCardInTx(cardId: number): Promise<void> {
  await db.unsafe(
    'DELETE FROM card_comment_reactions WHERE comment_id IN (SELECT id FROM card_comments WHERE card_id = ?)',
    [cardId],
  )
  await db.unsafe('DELETE FROM deployment_cards WHERE card_id = ?', [cardId])
  await db.unsafe('DELETE FROM github_comment_tombstones WHERE card_id = ?', [cardId])
  await db.unsafe('DELETE FROM card_checklists WHERE card_id = ?', [cardId])
  await db.unsafe('DELETE FROM card_comments WHERE card_id = ?', [cardId])
  await db.unsafe('DELETE FROM card_relations WHERE source_card_id = ? OR target_card_id = ?', [cardId, cardId])
  try {
    await db.unsafe('DELETE FROM inbox_item_states WHERE activity_log_id IN (SELECT id FROM activity_logs WHERE card_id = ?)', [cardId])
  }
  catch {}
  await db.unsafe('UPDATE cards SET parent_card_id = NULL, revision = revision + 1 WHERE parent_card_id = ?', [cardId])
  await db.unsafe('DELETE FROM cards WHERE id = ?', [cardId])
}
