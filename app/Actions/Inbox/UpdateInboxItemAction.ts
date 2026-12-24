import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, ensureUserWorkspace, jsonResponse, readJsonBody } from '../../Support/access'
import { first, invalid } from '../../Support/cards'

export default new Action({
  name: 'UpdateInboxItemAction',
  description: 'POST /inbox/:activityId/state',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const activityId = Number(request.params?.activityId)
    if (!Number.isSafeInteger(activityId) || activityId <= 0)
      return invalid('activityId', 'Invalid inbox item ID.')

    const act = await first('SELECT id, workspace_id FROM activity_logs WHERE id = ? AND workspace_id = ?', [activityId, workspace.id])
    if (!act)
      return jsonResponse({ error: 'Inbox item not found' }, 404)

    const body = await readJsonBody(request)
    const now = new Date().toISOString()
    const existing = await first('SELECT * FROM inbox_item_states WHERE user_id = ? AND activity_log_id = ?', [user.id, activityId])
    const readAt = body.read === true ? (existing?.read_at || now) : body.read === false ? null : (existing?.read_at ?? null)
    const archivedAt = body.archive === true ? (existing?.archived_at || now) : body.archive === false ? null : (existing?.archived_at ?? null)
    const snoozedUntil = body.snooze_until !== undefined
      ? (body.snooze_until && Number.isFinite(Date.parse(String(body.snooze_until))) ? new Date(String(body.snooze_until)).toISOString() : null)
      : (existing?.snoozed_until ?? null)
    await db.unsafe(
      `INSERT INTO inbox_item_states (user_id, workspace_id, activity_log_id, read_at, archived_at, snoozed_until, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, activity_log_id) DO UPDATE SET
         read_at = excluded.read_at,
         archived_at = excluded.archived_at,
         snoozed_until = excluded.snoozed_until,
         updated_at = excluded.updated_at`,
      [user.id, workspace.id, activityId, readAt, archivedAt, snoozedUntil, now, now],
    )
    return jsonResponse({ ok: true, activity_log_id: activityId, read_at: readAt, archived_at: archivedAt, snoozed_until: snoozedUntil })
  },
})
