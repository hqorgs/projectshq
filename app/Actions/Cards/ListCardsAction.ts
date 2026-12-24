import { Action } from '@stacksjs/actions/runtime'
import { currentUser, findOwnedBoard, jsonResponse } from '../../Support/access'
import { hydrateBoardData, pageOptions } from '../../Support/board-data'

export default new Action({
  name: 'ListCardsAction',
  description: 'GET /boards/:boardId/cards',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const board = await findOwnedBoard(user, Number(request.params?.boardId))
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)

    const data = await hydrateBoardData(board.id, pageOptions(request))
    return jsonResponse(data)
  },
})
