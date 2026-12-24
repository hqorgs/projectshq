import { Action } from '@stacksjs/actions/runtime'
import { currentUser, findOwnedBoard, jsonResponse } from '../../Support/access'
import { rows } from '../../Support/cards'
import { safeJsonArray } from '../../Support/presenters'

export default new Action({
  name: 'ListTemplatesAction',
  description: 'GET /boards/:boardId/templates',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const board = await findOwnedBoard(user, Number(request.params?.boardId))
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)

    const list = await rows<any>('SELECT * FROM board_templates WHERE board_id = ? ORDER BY name COLLATE NOCASE ASC', [board.id])
    return jsonResponse({
      templates: list.map(t => ({
        ...t,
        labels: safeJsonArray(t.labels_json),
        checklist: safeJsonArray(t.checklist_json),
      })),
    })
  },
})
