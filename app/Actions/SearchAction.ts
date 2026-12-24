import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, ensureUserWorkspace, jsonResponse, STATE_CATEGORIES } from '../Support/access'
import { hydrateCardCounts } from '../Support/board-data'
import { validDate } from '../Support/cards'
import { formatCard } from '../Support/presenters'

export default new Action({
  name: 'SearchAction',
  description: 'GET /search',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const url = new URL(request.url, 'http://localhost')
    const rawQ = (url.searchParams.get('q') || '').trim()
    const q = rawQ.toLowerCase()
    const priority = (url.searchParams.get('priority') || '').trim().toLowerCase()
    const boardId = Number(url.searchParams.get('board_id'))
    const assigneeId = Number(url.searchParams.get('assignee_id'))
    const label = (url.searchParams.get('label') || '').trim().toLowerCase()
    const stateCategory = (url.searchParams.get('state_category') || '').trim().toLowerCase()
    const hasPr = url.searchParams.get('has_pr')
    const dueBefore = (url.searchParams.get('due_before') || '').trim()
    const dueAfter = (url.searchParams.get('due_after') || '').trim()
    const includeArchived = ['1', 'true'].includes(url.searchParams.get('include_archived') || '')
    const rawLimit = Number(url.searchParams.get('limit'))
    const limit = Math.max(1, Math.min(50, Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 25))

    const facetParams: unknown[] = [workspace.id]
    let facetWhere = `b.workspace_id = ? AND b.is_archived = 0 AND b.member_user_id IS NULL${includeArchived ? '' : ' AND c.is_archived = 0'}`

    if (Number.isSafeInteger(boardId) && boardId > 0) {
      facetWhere += ' AND c.board_id = ?'
      facetParams.push(boardId)
    }

    if (['urgent', 'high', 'medium', 'low'].includes(priority)) {
      facetWhere += ' AND c.priority = ?'
      facetParams.push(priority)
    }

    if (Number.isSafeInteger(assigneeId) && assigneeId > 0) {
      facetWhere += ' AND c.assignee_user_id = ?'
      facetParams.push(assigneeId)
    }

    if (label) {
      facetWhere += ` AND EXISTS (SELECT 1 FROM json_each(COALESCE(c.labels_json, '[]')) je WHERE LOWER(json_extract(je.value, '$.name')) = ?)`
      facetParams.push(label)
    }

    if (STATE_CATEGORIES.includes(stateCategory as any)) {
      facetWhere += ' AND col.state_category = ?'
      facetParams.push(stateCategory)
    }

    if (hasPr === '1' || hasPr === 'true')
      facetWhere += ' AND c.github_pr_number IS NOT NULL'

    if (validDate(dueBefore) && dueBefore) {
      facetWhere += ' AND c.due_date IS NOT NULL AND c.due_date <= ?'
      facetParams.push(dueBefore)
    }

    if (validDate(dueAfter) && dueAfter) {
      facetWhere += ' AND c.due_date IS NOT NULL AND c.due_date >= ?'
      facetParams.push(dueAfter)
    }

    let found: any[] = []
    const boundedQ = rawQ.slice(0, 200)
    const ftsTerms = boundedQ.split(/\s+/).map(t => t.replace(/[^\p{L}\p{N}_-]/gu, '')).filter(Boolean).slice(0, 12)
    let usedFts = false

    if (ftsTerms.length > 0) {
      const ftsQuery = ftsTerms.map(t => `"${t}"*`).join(' AND ')

      try {
        found = ((await db.unsafe(
          `SELECT c.*, b.name AS board_name, b.key_prefix AS board_key_prefix, col.name AS column_name, col.slug AS column_slug, col.color AS column_color,
                  bm25(cards_fts, 10.0, 5.0, 1.0, 2.0) AS rank
           FROM cards_fts
           JOIN cards c ON c.id = cards_fts.rowid
           JOIN boards b ON b.id = c.board_id
           LEFT JOIN board_columns col ON col.id = c.column_id
           WHERE cards_fts MATCH ? AND ${facetWhere}
           ORDER BY rank ASC, c.updated_at DESC
           LIMIT ?`,
          [ftsQuery, ...facetParams, limit],
        )) as unknown as any[]) ?? []
        usedFts = true
      }
      catch {
        usedFts = false
      }
    }

    if (!usedFts || (q && found.length === 0)) {
      const likeParams = [...facetParams]
      let where = facetWhere

      if (q) {
        const escapedQ = q.slice(0, 200).replace(/[\\%_]/g, '\\$&')
        const like = `%${escapedQ}%`
        where += ` AND (LOWER(c.card_key) LIKE ? ESCAPE '\\' OR LOWER(c.title) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(c.description, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(c.labels_json, '')) LIKE ? ESCAPE '\\')`
        likeParams.push(like, like, like, like)
      }

      likeParams.push(limit)
      found = ((await db.unsafe(
        `SELECT c.*, b.name AS board_name, b.key_prefix AS board_key_prefix, col.name AS column_name, col.slug AS column_slug, col.color AS column_color
         FROM cards c
         JOIN boards b ON b.id = c.board_id
         LEFT JOIN board_columns col ON col.id = c.column_id
         WHERE ${where}
         ORDER BY c.updated_at DESC, c.id DESC
         LIMIT ?`,
        likeParams,
      )) as unknown as any[]) ?? []
    }

    const { checklistMap, commentMap, subIssueMap, blockedByMap } = await hydrateCardCounts(found.map(r => Number(r.id)))
    return jsonResponse({
      results: found.map(r => ({
        ...formatCard(r, checklistMap.get(Number(r.id)), commentMap.get(Number(r.id)) ?? 0, {
          subIssues: subIssueMap.get(Number(r.id)),
          blockedByCount: blockedByMap.get(Number(r.id)) ?? 0,
        }),
        board_name: r.board_name,
        board_key_prefix: r.board_key_prefix,
        column_name: r.column_name,
        column_slug: r.column_slug,
        column_color: r.column_color,
      })),
    })
  },
})
