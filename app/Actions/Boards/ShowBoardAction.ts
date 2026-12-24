import { Action } from '@stacksjs/actions/runtime'
import { currentUser, findOwnedBoard, jsonResponse } from '../../Support/access'
import { hydrateBoardData, pageOptions } from '../../Support/board-data'

export default new Action({
  name: 'ShowBoardAction',
  description: 'GET /boards/:boardId',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const boardId = Number(request.params?.boardId)
    const board = await findOwnedBoard(user, boardId)
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)

    const data = await hydrateBoardData(board.id, pageOptions(request))
    return jsonResponse({ board, ...data })
  },
})
