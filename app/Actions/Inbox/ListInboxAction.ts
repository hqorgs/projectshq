import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'
import { rows } from '../../Support/cards'
import { inboxFilter } from '../../Support/inbox'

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
    const inbox = inboxFilter(user)
    const now = new Date().toISOString()
    let rawItems: any[] = []
    let trueUnreadCount: number | null = null

    rawItems = ((await db.unsafe(
      `SELECT a.*, c.card_key, c.title AS card_title, c.board_id AS card_board_id, c.priority AS card_priority,
              c.assignee_user_id AS card_assignee_user_id, b.name AS board_name, b.color AS board_color,
              s.read_at AS state_read_at, s.archived_at AS state_archived_at, s.snoozed_until AS state_snoozed_until
       FROM activity_logs a
       LEFT JOIN cards c ON c.id = a.card_id
       LEFT JOIN boards b ON b.id = COALESCE(c.board_id, a.board_id)
       LEFT JOIN inbox_item_states s ON s.activity_log_id = a.id AND s.user_id = ?
       WHERE a.workspace_id = ?
         ${includeArchived ? '' : 'AND s.archived_at IS NULL AND (s.snoozed_until IS NULL OR s.snoozed_until <= ?)'}
         AND ${inbox.sql}
       ORDER BY a.id DESC
       LIMIT ?`,
      includeArchived
        ? [user.id, workspace.id, ...inbox.params, limit]
        : [user.id, workspace.id, now, ...inbox.params, limit],
    )) as unknown as any[]) ?? []
    if (includeArchived || rawItems.length >= limit) {
      const unreadCandidates = await rows<{ summary: string | null, action: string | null, card_assignee_user_id: number | null }>(
        `SELECT a.summary, a.action, c.assignee_user_id AS card_assignee_user_id
         FROM activity_logs a
         LEFT JOIN cards c ON c.id = a.card_id
         LEFT JOIN inbox_item_states s ON s.activity_log_id = a.id AND s.user_id = ?
         WHERE a.workspace_id = ?
           AND s.read_at IS NULL AND s.archived_at IS NULL AND (s.snoozed_until IS NULL OR s.snoozed_until <= ?)
           AND ${inbox.sql}
         ORDER BY a.id DESC
         LIMIT 500`,
        [user.id, workspace.id, now, ...inbox.params],
      )
      trueUnreadCount = unreadCandidates.filter((row) => {
        if (Number(row.card_assignee_user_id) === Number(user.id) || row.action === 'github.pr_linked')
          return true

        return inbox.mentions(String(row.summary || ''))
      }).length
    }

    const items = rawItems.map((item) => {
      const summaryText = String(item.summary || '')
      const isMention = inbox.mentions(summaryText)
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
