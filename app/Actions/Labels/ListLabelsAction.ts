import { Action } from '@stacksjs/actions/runtime'
import { currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'
import { rows } from '../../Support/cards'
import { safeJsonArray } from '../../Support/presenters'

export default new Action({
  name: 'ListLabelsAction',
  description: 'GET /labels',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const catalog = await rows<any>('SELECT * FROM workspace_labels WHERE workspace_id = ? ORDER BY name COLLATE NOCASE ASC', [workspace.id])
    const cardRows = await rows<{ labels_json: string }>(
      'SELECT c.labels_json FROM cards c JOIN boards b ON b.id = c.board_id WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0',
      [workspace.id],
    )
    const usage = new Map<string, { name: string, color: string, count: number }>()

    for (const row of cardRows) {
      for (const l of safeJsonArray(row.labels_json)) {
        const name = String(l?.name || '').trim()
        if (!name)
          continue

        const key = name.toLowerCase()
        const cur = usage.get(key) ?? { name, color: String(l?.color || '#4a52d6'), count: 0 }
        cur.count++
        usage.set(key, cur)
      }
    }

    const byKey = new Map<string, any>()

    for (const item of catalog) {
      const key = String(item.name).toLowerCase()
      byKey.set(key, { ...item, usage_count: usage.get(key)?.count ?? 0 })
    }

    for (const [key, info] of usage) {
      if (!byKey.has(key))
        byKey.set(key, { id: null, workspace_id: workspace.id, name: info.name, color: info.color, description: null, usage_count: info.count })
    }

    return jsonResponse({ labels: [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name)) })
  },
})
