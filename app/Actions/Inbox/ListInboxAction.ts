import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'
import { rows } from '../../Support/cards'

export default new Action({
  name: 'ListInboxAction',
  description: 'GET /inbox',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const url = new URL(request.url, 'http://localhost')
    const rawLimit = Number(url.searchParams.get('limit'))
    const limit = Math.max(1, Math.min(100, Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 50))
    const includeArchived = ['1', 'true'].includes(url.searchParams.get('include_archived') || '')
    const firstName = String(user.name || '').trim().toLowerCase().split(/\s+/)[0] || ''
    const emailHandle = String(user.email || '').trim().toLowerCase().split('@')[0] || ''
    const escapeLike = (v: string) => v.replace(/[\\%_]/g, '\\$&')
    const escapeRx = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const mentionA = firstName ? `%@${escapeLike(firstName)}%` : '%@__never__%'
    const mentionB = emailHandle ? `%@${escapeLike(emailHandle)}%` : '%@__never__%'
    const mentionRxA = firstName ? new RegExp(`(?:^|[\\s(\\[.,;:!?"'])@${escapeRx(firstName)}(?=$|[\\s)\\].,;:!?"'])`, 'i') : null
    const mentionRxB = emailHandle ? new RegExp(`(?:^|[\\s(\\[.,;:!?"'])@${escapeRx(emailHandle)}(?=$|[\\s)\\].,;:!?"'])`, 'i') : null
    const now = new Date().toISOString()
    let rawItems: any[] = []
    let trueUnreadCount: number | null = null

    try {
      rawItems = ((await db.unsafe(
        `SELECT a.*, c.card_key, c.title AS card_title, c.board_id AS card_board_id, c.priority AS card_priority,
                c.assignee_user_id AS card_assignee_user_id, b.name AS board_name, b.color AS board_color,
                s.read_at AS state_read_at, s.archived_at AS state_archived_at, s.snoozed_until AS state_snoozed_until
         FROM activity_logs a
         LEFT JOIN cards c ON c.id = a.card_id
         LEFT JOIN boards b ON b.id = COALESCE(c.board_id, a.board_id)
         LEFT JOIN inbox_item_states s ON s.activity_log_id = a.id AND s.user_id = ?
         WHERE a.workspace_id = ?
           AND ((a.actor_user_id IS NOT NULL AND a.actor_user_id != ?) OR (a.actor_user_id IS NULL AND LOWER(COALESCE(a.actor_name, '')) != LOWER(?)))
           ${includeArchived ? '' : 'AND s.archived_at IS NULL AND (s.snoozed_until IS NULL OR s.snoozed_until <= ?)'}
           AND (
             c.assignee_user_id = ?
             OR LOWER(a.summary) LIKE ? ESCAPE '\\'
             OR LOWER(a.summary) LIKE ? ESCAPE '\\'
             OR a.action = 'github.pr_linked'
           )
         ORDER BY a.id DESC
         LIMIT ?`,
        includeArchived
          ? [user.id, workspace.id, user.id, user.name || '', user.id, mentionA, mentionB, limit]
          : [user.id, workspace.id, user.id, user.name || '', now, user.id, mentionA, mentionB, limit],
      )) as unknown as any[]) ?? []
      if (includeArchived || rawItems.length >= limit) {
        const unreadCandidates = await rows<{ summary: string | null, action: string | null, card_assignee_user_id: number | null }>(
          `SELECT a.summary, a.action, c.assignee_user_id AS card_assignee_user_id
           FROM activity_logs a
           LEFT JOIN cards c ON c.id = a.card_id
           LEFT JOIN inbox_item_states s ON s.activity_log_id = a.id AND s.user_id = ?
           WHERE a.workspace_id = ?
             AND ((a.actor_user_id IS NOT NULL AND a.actor_user_id != ?) OR (a.actor_user_id IS NULL AND LOWER(COALESCE(a.actor_name, '')) != LOWER(?)))
             AND s.read_at IS NULL AND s.archived_at IS NULL AND (s.snoozed_until IS NULL OR s.snoozed_until <= ?)
             AND (
               c.assignee_user_id = ?
               OR LOWER(a.summary) LIKE ? ESCAPE '\\'
               OR LOWER(a.summary) LIKE ? ESCAPE '\\'
               OR a.action = 'github.pr_linked'
             )
           ORDER BY a.id DESC
           LIMIT 500`,
          [user.id, workspace.id, user.id, user.name || '', now, user.id, mentionA, mentionB],
        )
        trueUnreadCount = unreadCandidates.filter((row) => {
          if (Number(row.card_assignee_user_id) === Number(user.id) || row.action === 'github.pr_linked')
            return true

          const text = String(row.summary || '')
          return Boolean((mentionRxA && mentionRxA.test(text)) || (mentionRxB && mentionRxB.test(text)))
        }).length
      }
    }
    catch {
      rawItems = ((await db.unsafe(
        `SELECT a.*, c.card_key, c.title AS card_title, c.board_id AS card_board_id, c.priority AS card_priority,
                c.assignee_user_id AS card_assignee_user_id, b.name AS board_name, b.color AS board_color
         FROM activity_logs a
         LEFT JOIN cards c ON c.id = a.card_id
         LEFT JOIN boards b ON b.id = COALESCE(c.board_id, a.board_id)
         WHERE a.workspace_id = ?
           AND LOWER(COALESCE(a.actor_name, '')) != LOWER(?)
           AND (
             c.assignee_user_id = ?
             OR LOWER(a.summary) LIKE ? ESCAPE '\\'
             OR LOWER(a.summary) LIKE ? ESCAPE '\\'
             OR a.action = 'github.pr_linked'
           )
         ORDER BY a.id DESC
         LIMIT ?`,
        [workspace.id, user.name || '', user.id, mentionA, mentionB, limit],
      )) as unknown as any[]) ?? []
    }

    const items = rawItems.map((item) => {
      const summaryText = String(item.summary || '')
      const isMention = Boolean((mentionRxA && mentionRxA.test(summaryText)) || (mentionRxB && mentionRxB.test(summaryText)))
      const reason: 'mention' | 'assigned' | 'comment' | 'activity' = isMention
        ? 'mention'
        : item.action === 'card.assigned' || Number(item.card_assignee_user_id) === Number(user.id)
          ? 'assigned'
          : String(item.action || '').startsWith('comment.')
            ? 'comment'
            : 'activity'
      return {
        ...item,
        board_id: item.card_board_id ?? item.board_id,
        reason,
        unread: !item.state_read_at,
        read_at: item.state_read_at ?? null,
        archived_at: item.state_archived_at ?? null,
        snoozed_until: item.state_snoozed_until ?? null,
      }
    }).filter((item) => {
      // Drop substring false-positive mentions if item was only matched by LIKE fallback
      const assigned = Number(item.card_assignee_user_id) === Number(user.id)
      return assigned || item.action === 'github.pr_linked' || item.reason === 'mention'
    })

    return jsonResponse({
      items,
      unreadCount: trueUnreadCount ?? items.filter(i => i.unread).length,
      lastSeenAt: null,
    })
  },
})
