import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedBoard, jsonResponse } from '../../Support/access'

export default new Action({
  name: 'ListSprintsAction',
  description: 'GET /boards/:boardId/sprints',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const board = await findOwnedBoard(user, Number(request.params?.boardId))
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)

    const sprints = ((await db.unsafe('SELECT * FROM sprints WHERE board_id = ? ORDER BY id DESC', [board.id])) as unknown as any[]) ?? []
    return jsonResponse({ sprints })
  },
})
