import { Action } from '@stacksjs/actions/runtime'
import { canManageWorkspace, currentUser, hasWorkspaceAccess, jsonResponse, readJsonBody } from '../../Support/access'
import { first, invalid } from '../../Support/cards'
import { MAX_JSON_FIELD } from '../../Support/input'

export default new Action({
  name: 'UpdateViewAction',
  description: 'PATCH /views/:viewId',
  method: 'PATCH',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const view = await first('SELECT * FROM saved_views WHERE id = ?', [Number(request.params?.viewId)])
    if (!view || !await hasWorkspaceAccess(user, view.workspace_id))
      return jsonResponse({ error: 'View not found' }, 404)
    if (Number(view.owner_user_id) !== Number(user.id) && !await canManageWorkspace(user.id, view.workspace_id, user.selectedTeamId))
      return jsonResponse({ error: 'Forbidden' }, 403)

    const body = await readJsonBody(request)
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : view.name
    const isShared = body.is_shared !== undefined ? (body.is_shared ? 1 : 0) : view.is_shared
    const icon = body.icon === undefined ? view.icon : (String(body.icon || '').trim().slice(0, 40) || null)
    const filtersJson = body.filters && typeof body.filters === 'object' ? JSON.stringify(body.filters) : view.filters_json
    const displayJson = body.display && typeof body.display === 'object' ? JSON.stringify(body.display) : view.display_json
    if (filtersJson.length > MAX_JSON_FIELD || displayJson.length > MAX_JSON_FIELD)
      return invalid('filters', 'Saved view payload is too large.')

    const updated = await first(
      'UPDATE saved_views SET name = ?, is_shared = ?, icon = ?, filters_json = ?, display_json = ?, updated_at = ? WHERE id = ? RETURNING *',
      [name, isShared, icon, filtersJson, displayJson, new Date().toISOString(), view.id],
    )
    return jsonResponse({
      view: {
        ...updated,
        is_shared: Boolean(updated.is_shared),
        filters: (() => { try { return JSON.parse(updated.filters_json || '{}') } catch { return {} } })(),
        display: (() => { try { return JSON.parse(updated.display_json || '{}') } catch { return {} } })(),
      },
    })
  },
})
