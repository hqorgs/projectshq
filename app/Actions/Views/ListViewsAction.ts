import { Action } from '@stacksjs/actions/runtime'
import { currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'
import { rows } from '../../Support/cards'

export default new Action({
  name: 'ListViewsAction',
  description: 'GET /views',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const list = await rows<any>(
      `SELECT * FROM saved_views
        WHERE workspace_id = ? AND (owner_user_id = ? OR is_shared = 1)
        ORDER BY position ASC, id ASC`,
      [workspace.id, user.id],
    )
    return jsonResponse({
      views: list.map(v => ({
        ...v,
        is_shared: Boolean(v.is_shared),
        filters: (() => { try { return JSON.parse(v.filters_json || '{}') } catch { return {} } })(),
        display: (() => { try { return JSON.parse(v.display_json || '{}') } catch { return {} } })(),
      })),
    })
  },
})
