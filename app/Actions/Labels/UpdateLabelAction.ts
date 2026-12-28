import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, ensureUserWorkspace, jsonResponse, readJsonBody } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { first, invalid, rows } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'
import { safeJsonArray } from '../../Support/presenters'

export default new Action({
  name: 'UpdateLabelAction',
  description: 'PATCH /labels/:labelId',
  method: 'PATCH',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    const existing = await first('SELECT * FROM workspace_labels WHERE id = ? AND workspace_id = ?', [Number(request.params?.labelId), workspace.id])
    if (!existing)
      return jsonResponse({ error: 'Label not found' }, 404)

    const body = await readJsonBody(request)
    const nextName = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : existing.name
    let nextColor = existing.color
    if (body.color !== undefined && body.color !== null && body.color !== '') {
      const colorCheck = await checkInput<{ color: string }>({ color: body.color }, { color: 'HexColor:6' })
      if (!colorCheck.ok)
        return invalid('color', 'Use a six-digit hex color (e.g. #4a52d6).')
      nextColor = colorCheck.value.color
    }
    const nextDesc = body.description !== undefined ? (String(body.description || '').trim().slice(0, 200) || null) : existing.description

    if (nextName.toLowerCase() !== String(existing.name).toLowerCase()) {
      const dup = await first('SELECT id FROM workspace_labels WHERE workspace_id = ? AND LOWER(name) = LOWER(?) AND id != ?', [workspace.id, nextName, existing.id])
      if (dup)
        return jsonResponse({ error: `A label named "${nextName}" already exists.` }, 409)
    }

    const now = new Date().toISOString()
    const needsCardRewrite = nextName !== existing.name || nextColor !== existing.color
    const label = await db.transaction(async () => {
      const updated = await first(
        'UPDATE workspace_labels SET name = ?, color = ?, description = ?, updated_at = ? WHERE id = ? RETURNING *',
        [nextName, nextColor, nextDesc, now, existing.id],
      )
      if (needsCardRewrite) {
        const oldLower = String(existing.name).toLowerCase()
        const affected = await rows<{ id: number, labels_json: string }>(
          `SELECT c.id, c.labels_json FROM cards c JOIN boards b ON b.id = c.board_id
            WHERE b.workspace_id = ?
              AND c.labels_json IS NOT NULL AND c.labels_json != '[]'
              AND EXISTS (SELECT 1 FROM json_each(c.labels_json) WHERE LOWER(json_extract(value, '$.name')) = ?)`,
          [workspace.id, oldLower],
        )

        for (const c of affected) {
          const parsed = safeJsonArray(c.labels_json)
          let changed = false
          const rewritten = parsed.map((l: any) => {
            if (String(l?.name || '').toLowerCase() === oldLower) {
              changed = true
              return { name: nextName, color: nextColor }
            }

            return l
          })
          if (changed)
            await db.unsafe('UPDATE cards SET labels_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?', [JSON.stringify(rewritten), now, c.id])
        }
      }

      return updated
    })
    publishWorkspaceEvent({ type: 'board.updated', workspaceId: workspace.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ label })
  },
})
