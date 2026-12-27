import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, ensureUserWorkspace, jsonResponse, readJsonBody } from '../../Support/access'
import { rows } from '../../Support/cards'
import { inboxFilter } from '../../Support/inbox'

export default new Action({
  name: 'MarkAllReadAction',
  description: 'POST /inbox/read-all',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const body = await readJsonBody(request)
    const inbox = inboxFilter(user)
    const now = new Date().toISOString()
    const rawIds = Array.isArray(body.ids)
      ? body.ids.map(Number).filter(n => Number.isSafeInteger(n) && n > 0).slice(0, 200)
      : null
    const ids = rawIds
      ? (rawIds.length
          ? (await rows<{ id: number }>(
              'SELECT id FROM activity_logs WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))',
              [workspace.id, JSON.stringify(rawIds)],
            )).map(r => Number(r.id))
          : [])
      : (await rows<{ id: number }>(
          `SELECT a.id FROM activity_logs a
           LEFT JOIN cards c ON c.id = a.card_id
           LEFT JOIN inbox_item_states s ON s.activity_log_id = a.id AND s.user_id = ?
           WHERE a.workspace_id = ? AND s.read_at IS NULL AND (s.snoozed_until IS NULL OR s.snoozed_until <= ?) AND ${inbox.sql}`,
          [user.id, workspace.id, now, ...inbox.params],
        )).map(r => Number(r.id))
    if (ids.length > 0) {
      await db.unsafe(
        `INSERT INTO inbox_item_states (user_id, workspace_id, activity_log_id, read_at, created_at, updated_at)
         SELECT ?, ?, CAST(je.value AS INTEGER), ?, ?, ?
           FROM json_each(?) je
          WHERE true
         ON CONFLICT(user_id, activity_log_id) DO UPDATE
           SET read_at = COALESCE(inbox_item_states.read_at, excluded.read_at),
               updated_at = excluded.updated_at`,
        [user.id, workspace.id, now, now, now, JSON.stringify(ids)],
      )
    }
    return jsonResponse({ ok: true, marked: ids.length })
  },
})
