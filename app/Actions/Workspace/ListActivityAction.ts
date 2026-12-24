import { Action } from '@stacksjs/actions/runtime'
import { currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'
import { rows } from '../../Support/cards'

export default new Action({
  name: 'ListActivityAction',
  description: 'GET /workspace/activity',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const url = new URL(request.url, 'http://localhost')
    const rawLimit = Number(url.searchParams.get('limit'))
    const limit = Math.max(1, Math.min(100, Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 40))
    const beforeId = Number(url.searchParams.get('before_id'))
    const actionPrefix = (url.searchParams.get('action') || '').trim().toLowerCase()
    const params: unknown[] = [workspace.id]
    let where = 'a.workspace_id = ?'

    if (Number.isSafeInteger(beforeId) && beforeId > 0) {
      where += ' AND a.id < ?'
      params.push(beforeId)
    }

    if (actionPrefix && /^[a-z0-9._-]{1,40}$/.test(actionPrefix)) {
      where += ' AND LOWER(a.action) LIKE ?'
      params.push(`${actionPrefix}%`)
    }

    params.push(limit + 1)
    const found = await rows<any>(
      `SELECT a.*, c.card_key, c.title AS card_title, b.name AS board_name
       FROM activity_logs a
       LEFT JOIN cards c ON c.id = a.card_id
       LEFT JOIN boards b ON b.id = COALESCE(c.board_id, a.board_id)
       WHERE ${where}
       ORDER BY a.id DESC
       LIMIT ?`,
      params,
    )
    const hasMore = found.length > limit
    if (hasMore)
      found.pop()
    return jsonResponse({
      activities: found,
      nextBeforeId: hasMore && found.length ? Number(found[found.length - 1]!.id) : null,
    })
  },
})
