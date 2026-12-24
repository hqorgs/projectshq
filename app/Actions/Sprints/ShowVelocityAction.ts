import { Action } from '@stacksjs/actions/runtime'
import { currentUser, findOwnedBoard, jsonResponse } from '../../Support/access'
import { rows } from '../../Support/cards'

export default new Action({
  name: 'ShowVelocityAction',
  description: 'GET /boards/:boardId/sprints/velocity',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const board = await findOwnedBoard(user, Number(request.params?.boardId))
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)

    const completed = await rows<any>(
      `SELECT id, name, start_date, end_date, committed_cards, delivered_cards, carried_cards,
              committed_points, delivered_points, carried_points
         FROM sprints
        WHERE board_id = ? AND status = 'completed'
        ORDER BY id DESC
        LIMIT 10`,
      [board.id],
    )
    const ordered = [...completed].reverse()
    const avgPoints = ordered.length
      ? Math.round((ordered.reduce((s, r) => s + Number(r.delivered_points || 0), 0) / ordered.length) * 10) / 10
      : 0
    const avgCards = ordered.length
      ? Math.round((ordered.reduce((s, r) => s + Number(r.delivered_cards || 0), 0) / ordered.length) * 10) / 10
      : 0
    return jsonResponse({
      board_id: board.id,
      cycles: ordered,
      average_delivered_points: avgPoints,
      average_delivered_cards: avgCards,
    })
  },
})
